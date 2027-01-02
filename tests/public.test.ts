import { describe, expect, it } from 'vitest';
import { Guard, LIMITS } from '../server/guard';
import { Matchmaker } from '../server/matchmaker';
import { Room, type Conn } from '../server/room';
import { NET, type RoomInfo, type ServerMessage } from '../src/net/protocol';

class Phone implements Conn {
  messages: ServerMessage[] = [];
  closed = false;
  send(d: string | ArrayBuffer): void {
    if (typeof d === 'string') this.messages.push(JSON.parse(d) as ServerMessage);
  }
  close(): void {
    this.closed = true;
  }
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.messages.filter((m) => m.t === t).pop() as Extract<ServerMessage, { t: T }> | undefined;
  }
  get room(): RoomInfo {
    return this.last('room')!;
  }
}

class Bed {
  now = 1_000_000;
  n = 0;
  room = new Room('ABCDE', { random32: () => 77 + this.n++, token: () => `segreto-${this.n++}` }, this.now, undefined, true);
  phones: Phone[] = [];

  tell(p: Phone, m: object): void {
    this.room.receive(p, JSON.stringify(m), this.now);
  }
  join(name: string, token?: string): Phone {
    const p = new Phone();
    this.phones.push(p);
    this.tell(p, { t: 'hello', name, token });
    return p;
  }
  run(seconds: number): void {
    for (let i = 0; i < seconds * 30; i++) {
      this.now += 1000 / 30;
      if (i % 30 === 0) for (const p of this.phones) if (!p.closed) this.tell(p, { t: 'ping' });
      this.room.update(this.now);
    }
  }
}

describe('stanza pubblica', () => {
  it('parte da sola con i bot nei posti liberi, senza host', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    expect(a.room).toMatchObject({ open: true, phase: 'lobby', countdown: NET.publicWait });
    bed.run(10);
    const b = bed.join('Bruno');
    expect(a.room.players.some((p) => p.host)).toBe(false);
    for (const t of ['start', 'cancel']) bed.tell(a, { t });
    bed.tell(a, { t: 'fill', on: false });
    expect(b.room).toMatchObject({ phase: 'lobby', fill: true });
    bed.run(NET.publicWait - 10 - NET.countdown + 0.5);
    expect(b.room.phase).toBe('countdown');
    bed.tell(a, { t: 'cancel' });
    expect(b.room.phase).toBe('countdown');
    bed.run(NET.countdown);
    expect(b.room.phase).toBe('playing');
    expect(b.room.players.filter((p) => p.bot === undefined).map((p) => p.name)).toEqual(['Anna', 'Bruno']);
    expect(b.room.players.length).toBe(NET.maxPlayers);
  });

  it('un nome volgare non entra, e nessuno può togliere gli altri', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    const rude = bed.join('Str0nzo');
    expect(rude.last('error')?.code).toBe('rude');
    expect(rude.closed).toBe(true);
    const b = bed.join('Bruno');
    bed.tell(a, { t: 'kick', id: b.room.you });
    expect(a.room.players.map((p) => p.name)).toEqual(['Anna', 'Bruno']);
  });

  it('chi si sta collegando tiene il suo posto finché può presentarsi, e chi cerca non trova la stanza piena', () => {
    const bed = new Bed();
    const list = new Matchmaker();
    const tell = (): void => list.tell({ code: 'ABCDE', ...bed.room.waitingFor! });
    for (let i = 0; i < NET.maxPlayers - 1; i++) bed.join(`P${i}`);
    tell();
    expect(list.find(bed.now)).toBe('ABCDE');
    // Apre il collegamento tardi, e si presenta ancora più tardi: oltre gli 8 secondi della promessa.
    bed.run(5);
    const slow = new Phone();
    bed.room.attach(slow, bed.now);
    tell();
    bed.run(6);
    tell();
    expect(list.find(bed.now)).toBeNull();
    bed.tell(slow, { t: 'hello', name: 'Lento' });
    expect(slow.last('error')).toBeUndefined();
    expect(slow.room.players).toHaveLength(NET.maxPlayers);
  });

  it('chi apre e non si presenta, o se ne va, libera subito il posto', () => {
    const bed = new Bed();
    bed.join('Anna');
    const [silent, quick] = [new Phone(), new Phone()];
    for (const p of [silent, quick]) bed.room.attach(p, bed.now);
    expect(bed.room.waitingFor?.free).toBe(NET.maxPlayers - 3);
    bed.room.detach(quick, bed.now);
    expect(bed.room.waitingFor?.free).toBe(NET.maxPlayers - 2);
    bed.run(10.1);
    expect(silent.closed).toBe(true);
    expect(bed.room.waitingFor?.free).toBe(NET.maxPlayers - 1);
  });

  it('piena non aspetta', () => {
    const bed = new Bed();
    for (let i = 0; i < NET.maxPlayers; i++) bed.join(`P${i}`);
    bed.run(NET.countdown + 0.3);
    expect(bed.room.phase).toBe('playing');
  });

  it('chi resta solo e se ne va lascia tutta l’attesa a chi arriva dopo', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    bed.run(NET.publicWait - 2);
    expect(bed.room.phase).toBe('countdown');
    bed.tell(a, { t: 'leave' });
    expect(bed.room.waitingFor).toBeNull();
    bed.run(60);
    expect(bed.room.phase).toBe('lobby');
    expect(bed.join('Bruno').room.countdown).toBe(NET.publicWait);
  });

  it('a partita cominciata non si entra, ma chi gioca può tornare; finita, non si riapre', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    const b = bed.join('Bruno');
    bed.run(NET.publicWait + 0.5);
    expect(bed.room.waitingFor).toBeNull();
    expect(bed.join('Tardi').last('error')?.code).toBe('over');
    const sheep = b.last('match')!.sheep;
    const token = b.last('joined')!.token;
    bed.room.detach(b, bed.now);
    const back = bed.join('Bruno', token);
    expect(back.last('match')!.sheep).toBe(sheep);
    // Se ne vanno tutti: i bot finiscono in fretta.
    bed.tell(a, { t: 'leave' });
    bed.tell(back, { t: 'leave' });
    bed.run(20);
    expect(bed.room.phase).toBe('lobby');
    expect(bed.room.waitingFor).toBeNull();
    expect(bed.join('Carla').last('error')?.code).toBe('over');
  });

  it('dopo un riavvio del server resta pubblica', () => {
    const bed = new Bed();
    bed.join('Anna');
    const again = (): Room => new Room('ABCDE', { random32: () => 1, token: () => 'x' }, bed.now, bed.room.save());
    expect(again().open).toBe(true);
    bed.run(NET.publicWait + 0.5);
    const p = new Phone();
    again().receive(p, JSON.stringify({ t: 'hello', name: 'Bruno' }), bed.now);
    expect(p.last('error')?.code).toBe('over');
  });

  it('una stanza con il codice non si propone mai a chi cerca', () => {
    const room = new Room('ABCDE', { random32: () => 1, token: () => 'x' }, 0);
    const p = new Phone();
    room.receive(p, JSON.stringify({ t: 'hello', name: 'Anna' }), 0);
    room.update(60_000);
    expect(p.room).toMatchObject({ open: false, fill: false, phase: 'lobby', countdown: 0 });
    expect(room.waitingFor).toBeNull();
  });
});

describe('ricerca', () => {
  it('manda tutti nella stessa stanza finché ci sono posti', () => {
    const m = new Matchmaker();
    expect(m.find(0)).toBeNull();
    m.opened('AAAAA', 0);
    for (let i = 1; i < NET.maxPlayers; i++) expect(m.find(i)).toBe('AAAAA');
    expect(m.find(100)).toBeNull();
  });

  it('sceglie la più piena, e dimentica chi è partito o non si fa più sentire', () => {
    const m = new Matchmaker();
    m.tell({ code: 'AAAAA', people: 1, free: 7, until: 20_000 });
    m.tell({ code: 'BBBBB', people: 3, free: 5, until: 15_000 });
    m.tell({ code: 'CCCCC', people: 8, free: 0, until: 20_000 });
    expect(m.find(0)).toBe('BBBBB');
    expect(m.find(14_500)).toBe('AAAAA');
    m.tell({ code: 'AAAAA', people: 0, free: 0, until: 0 });
    expect(m.find(14_600)).toBeNull();
  });

  it('un posto promesso a chi non arriva torna libero', () => {
    const m = new Matchmaker();
    m.tell({ code: 'AAAAA', people: 7, free: 1, until: 60_000 });
    expect(m.find(0)).toBe('AAAAA');
    expect(m.find(1000)).toBeNull();
    expect(m.find(9000)).toBe('AAAAA');
  });

  it('chi è arrivato non conta due volte', () => {
    const m = new Matchmaker();
    m.opened('AAAAA', 0);
    m.find(0);
    m.tell({ code: 'AAAAA', people: 2, free: 6, until: 20_000 });
    for (let i = 0; i < 6; i++) expect(m.find(1)).toBe('AAAAA');
    expect(m.find(1)).toBeNull();
  });

  it('ha un limite per indirizzo', () => {
    const g = new Guard();
    expect(Array.from({ length: 99 }, () => g.find(0)).filter(Boolean).length).toBe(LIMITS.find.max);
  });
});
