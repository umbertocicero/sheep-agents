import { describe, expect, it } from 'vitest';
import { Room, type Conn } from '../server/room';
import { FLAG, NET, cleanName, decodeSnapshot, type RoomInfo, type ServerMessage, type Snapshot } from '../src/net/protocol';
import { decodeFilm, encodeFilm } from '../src/film/film';
import { NetWorld } from '../src/net/netWorld';
import { newJump } from '../src/sim/jump';
import { predictStep, type Body } from '../src/net/predict';
import { qrMatrix } from '../src/net/qr';
import { cloneConfig } from '../src/config';
import { OnlineMode } from '../src/sim/modes/online';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand } from '../src/sim/types';

class Phone implements Conn {
  messages: ServerMessage[] = [];
  snaps: Snapshot[] = [];
  raw: string[] = [];
  closed: number | null = null;

  constructor(readonly bed: Bed, name: string, token?: string) {
    this.tell({ t: 'hello', name, token });
  }

  tell(m: object): void {
    this.bed.room.receive(this, JSON.stringify(m), this.bed.now);
  }

  send(d: string | ArrayBuffer): void {
    if (typeof d === 'string') {
      this.raw.push(d);
      this.messages.push(JSON.parse(d) as ServerMessage);
    } else this.snaps.push(decodeSnapshot(d)!);
  }

  close(code: number): void {
    this.closed = code;
  }

  drop(): void {
    this.bed.room.detach(this, this.bed.now);
  }

  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.messages.filter((m) => m.t === t).pop() as Extract<ServerMessage, { t: T }> | undefined;
  }

  get room(): RoomInfo {
    return this.last('room')!;
  }

  get token(): string {
    return this.last('joined')!.token;
  }

  get host(): boolean {
    return this.room.players.find((p) => p.id === this.room.you)!.host;
  }
}

class Bed {
  now = 1_000_000;
  private n = 0;
  readonly room: Room;
  alive = new Set<Phone>();

  constructor(seed = 77) {
    this.room = new Room('ABCDE', { random32: () => seed++, token: () => `segreto-${++this.n}` }, this.now);
  }

  join(name: string, token?: string): Phone {
    const p = new Phone(this, name, token);
    this.alive.add(p);
    return p;
  }

  /** Fa scorrere il tempo; i telefoni "vivi" mandano un segnale ogni secondo. */
  run(seconds: number, each?: () => void): void {
    const steps = Math.round(seconds * 30);
    for (let i = 0; i < steps; i++) {
      this.now += 1000 / 30;
      if (i % 30 === 0) for (const p of this.alive) p.tell({ t: 'ping' });
      each?.();
      this.room.update(this.now);
    }
  }

  start(host: Phone): void {
    host.tell({ t: 'start' });
    this.run(NET.countdown + 0.2);
  }
}

const still = (s: number, f = 0) => ({ t: 'cmd', s, x: 0, z: 0, f, y: 0, p: 0, a: 0, r: 0 });

describe('stanza', () => {
  it('chi crea è host e solo lui può far partire, con almeno 2 giocatori', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    expect(a.host).toBe(true);
    a.tell({ t: 'start' });
    expect(a.room.phase).toBe('lobby');
    const b = bed.join('Bruno');
    expect(b.host).toBe(false);
    b.tell({ t: 'start' });
    expect(a.room.phase).toBe('lobby');
    a.tell({ t: 'start' });
    expect(b.room.phase).toBe('countdown');
    expect(b.room.countdown).toBe(NET.countdown);
  });

  it('il conto alla rovescia si annulla, o si ferma se si resta soli', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    const b = bed.join('Bruno');
    a.tell({ t: 'start' });
    bed.run(2);
    b.tell({ t: 'cancel' });
    expect(a.room.phase).toBe('countdown');
    a.tell({ t: 'cancel' });
    expect(a.room.phase).toBe('lobby');
    a.tell({ t: 'start' });
    b.drop();
    expect(a.room.phase).toBe('lobby');
    bed.run(6);
    expect(a.last('match')).toBe(undefined);
  });

  it("se l'host esce, il ruolo passa a chi è entrato per primo", () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    const b = bed.join('Bruno');
    const c = bed.join('Carla');
    bed.alive.delete(a);
    a.tell({ t: 'leave' });
    expect(b.host).toBe(true);
    expect(c.host).toBe(false);
    expect(b.room.players.length).toBe(2);
  });

  it("l'host può uscire dall'app per mandare il link senza perdere il ruolo", () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    const b = bed.join('Bruno');
    bed.alive.delete(a);
    a.drop();
    bed.run(90);
    expect(b.host).toBe(false);
    const a2 = bed.join('Anna', a.token);
    expect(a2.host).toBe(true);
    bed.alive.delete(a2);
    a2.drop();
    bed.run(NET.hostGrace + 2);
    expect(b.host).toBe(true);
  });

  it('accetta al massimo 8 giocatori', () => {
    const bed = new Bed();
    for (let i = 0; i < NET.maxPlayers; i++) bed.join(`G${i}`);
    const extra = bed.join('Di troppo');
    expect(extra.last('error')?.code).toBe('full');
    expect(extra.closed).toBe(4000);
  });

  it('ripulisce i nomi e ignora i messaggi malformati', () => {
    expect(cleanName('  <b>Zoe</b>\n\u0000 con nome lunghissimo ')).toBe('<b>Zoe</b> con n');
    for (const empty of ['   ', '\u200b\u200b', '...', null]) expect(cleanName(empty)).toBe('');
    const bed = new Bed();
    const a = bed.join('Anna');
    const b = bed.join('Bruno');
    for (const bad of ['', '{', 'null', '[]', '{"t":"cmd","x":"a"}', 'x'.repeat(5000)]) bed.room.receive(a, bad, bed.now);
    bed.start(a);
    a.tell({ t: 'cmd', s: 1e99, x: 1e9, z: null, f: -5, y: 'NaN', p: {}, a: [], r: -1 });
    bed.run(1);
    expect(b.snaps.length).toBeGreaterThan(10);
    expect(b.snaps.at(-1)!.sheep.every((s) => Number.isFinite(s.x) && Math.abs(s.x) <= 40)).toBe(true);
  });

  it('senza nome non si entra', () => {
    const bed = new Bed();
    const x = bed.join('  ');
    expect(x.last('error')?.code).toBe('name');
    expect(x.closed).toBe(4000);
    expect(bed.join('Anna').room.players.length).toBe(1);
  });

  it('ogni giocatore ha un colore diverso, che resta suo', () => {
    const bed = new Bed();
    const all = Array.from({ length: NET.maxPlayers }, (_, i) => bed.join(`G${i}`));
    const colors = (p: Phone) => Object.fromEntries(p.room.players.map((q) => [q.name, q.color]));
    const before = colors(all[0]);
    expect(new Set(Object.values(before)).size).toBe(NET.maxPlayers);
    bed.alive.delete(all[2]);
    all[2].tell({ t: 'leave' });
    bed.join('Nuovo');
    const { Nuovo, ...rest } = colors(all[0]);
    expect(Nuovo).toBe(before.G2);
    for (const [name, c] of Object.entries(rest)) expect(c).toBe(before[name]);
    // Una stanza salvata prima dei colori li riceve al risveglio.
    const saved = bed.room.save();
    for (const p of saved.players) delete p.color;
    const again = new Room('ABCDE', { random32: () => 1, token: () => 'nuovo' }, bed.now, saved);
    expect(new Set(again.save().players.map((p) => p.color)).size).toBe(NET.maxPlayers);
  });

  it('sopravvive a uno spegnimento del server tra una partita e l’altra', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    bed.join('Bruno');
    const saved = JSON.parse(JSON.stringify(bed.room.save()));
    const again = new Bed();
    (again as { room: Room }).room = new Room('ABCDE', { random32: () => 1, token: () => 'nuovo' }, again.now, saved);
    const a2 = again.join('Anna', a.token);
    expect(a2.host).toBe(true);
    expect(a2.room.players.map((p) => p.name)).toEqual(['Anna', 'Bruno']);
  });
});

describe('partita online', () => {
  function playing(seed = 77) {
    const bed = new Bed(seed);
    const a = bed.join('Anna');
    const b = bed.join('Bruno');
    bed.start(a);
    return { bed, a, b, sa: a.last('match')!.sheep!, sb: b.last('match')!.sheep! };
  }

  it('ognuno conosce solo la propria pecora; nessun ruolo, seed o abbinamento esce prima della fine', () => {
    const { bed, a, b, sa, sb } = playing();
    expect(sa).not.toBe(sb);
    bed.run(40);
    for (const p of [a, b]) {
      const text = p.raw.join('\n');
      for (const secret of ['role', 'seed', 'left', 'human', 'player"', 'agentIds']) expect(text.includes(secret)).toBe(false);
      expect(p.messages.filter((m) => m.t === 'match').length).toBe(1);
      expect(p.messages.some((m) => m.t === 'end')).toBe(false);
      for (const r of p.messages) if (r.t === 'room') for (const q of r.players) expect('sheep' in q).toBe(false);
      // Da vivi, nessun segno che distingua un agente.
      for (const s of p.snaps) for (const q of s.sheep) if (q.alive) expect(q.deadAgent).toBe(false);
    }
    expect(a.raw.some((r) => r.includes(b.token))).toBe(false);
  });

  it('tutti ricevono lo stesso numero per i belati, anche chi si ricollega', () => {
    const { bed, a, b } = playing();
    const voices = a.last('match')!.voices;
    expect(typeof voices).toBe('number');
    expect(b.last('match')!.voices).toBe(voices);
    // Non deve essere il seed (77), da cui si ricaverebbero i ruoli.
    expect(voices).not.toBe(77);
    b.drop();
    bed.alive.delete(b);
    const b2 = bed.join('Bruno', b.token);
    expect(b2.last('match')!.voices).toBe(voices);
  });

  it('chi arriva tardi guarda e gioca la successiva', () => {
    const { bed, a, b } = playing();
    const c = bed.join('Carla');
    expect(c.last('match')!.sheep).toBe(null);
    expect(c.room.players.find((p) => p.name === 'Carla')!.waiting).toBe(true);
    bed.run(1);
    expect(c.snaps.length).toBeGreaterThan(5);
    c.tell({ ...still(1), x: 1 });
    const sim = (bed.room as unknown as { sim: Simulation }).sim;
    sim.sheep[b.last('match')!.sheep!].alive = false;
    bed.run(1);
    expect(c.last('end')!.agents.some((x) => x.you)).toBe(false);
    expect(b.room.phase).toBe('lobby');
    bed.start(a);
    expect(typeof c.last('match')!.sheep).toBe('number');
  });

  it('riconnessione: si riprende la stessa pecora entro 30 s, poi esce dalla partita', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    const b = bed.join('Bruno');
    bed.join('Carla');
    bed.start(a);
    const sb = b.last('match')!.sheep!;
    b.drop();
    bed.alive.delete(b);
    bed.run(5);
    const b2 = bed.join('Bruno', b.token);
    expect(b2.last('match')!.sheep).toBe(sb);
    b2.drop();
    bed.alive.delete(b2);
    bed.run(NET.matchGrace + 2);
    const b3 = bed.join('Bruno', b.token);
    expect(a.room.phase).toBe('playing');
    expect(a.snaps.at(-1)!.agentsAlive).toBe(2);
    expect(b3.last('match')!.sheep).toBe(null);
  });

  it('chi tace o cade lampeggia per tutti, la sua pecora si muove da sola, e al ritorno la riprende', () => {
    for (const closes of [true, false]) {
      const bed = new Bed();
      const [a, b] = ['Anna', 'Bruno', 'Carla'].map((n) => bed.join(n));
      bed.start(a);
      const sb = b.last('match')!.sheep!;
      const sim = (bed.room as unknown as { sim: Simulation }).sim;
      const online = () => a.room.players.map((p) => p.online);
      sim.sheep[sb].agent!.kills = 1;
      // Un attimo senza rete non si nota.
      bed.alive.delete(b);
      if (closes) b.drop();
      bed.run(1);
      expect(online()).toEqual([true, true, true]);
      bed.run(NET.silentNeutral);
      expect(online()).toEqual([true, false, true]);
      const from = { x: sim.sheep[sb].x, z: sim.sheep[sb].z };
      let moved = 0;
      sim.triggerPanic('thunder');
      bed.run(15, () => (moved = Math.max(moved, Math.hypot(sim.sheep[sb].x - from.x, sim.sheep[sb].z - from.z))));
      expect(moved).toBeGreaterThan(1);
      expect(a.room.phase).toBe('playing');
      expect(a.snaps.at(-1)!.agentsAlive).toBe(3);
      if (closes) expect(bed.join('Bruno', b.token).last('match')!.sheep).toBe(sb);
      else {
        bed.alive.add(b);
        bed.run(1.1);
      }
      expect(online()).toEqual([true, true, true]);
      expect(a.room.players[1].waiting).toBe(false);
      expect(sim.sheep[sb].brain).toBe(null);
      expect(sim.sheep[sb].agent!.kills).toBe(1);
    }
  });

  it('chi non torna esce dopo 30 s; se spariscono tutti la partita finisce', () => {
    const bed = new Bed();
    const [a, b, c] = ['Anna', 'Bruno', 'Carla'].map((n) => bed.join(n));
    bed.start(a);
    bed.alive.delete(b);
    bed.run(NET.matchGrace - 1);
    expect(a.room.players[1]).toMatchObject({ online: false, waiting: false });
    bed.run(2.5);
    expect(a.room.players[1]).toMatchObject({ online: false, waiting: true });
    expect(a.room.phase).toBe('playing');
    bed.alive.delete(a);
    bed.alive.delete(c);
    a.drop();
    bed.run(NET.matchGrace + 2);
    expect(bed.room.phase).toBe('lobby');
  });

  it('gli agenti sono solo le persone collegate', () => {
    for (const n of [2, 3, NET.maxPlayers]) {
      const bed = new Bed();
      const phones = Array.from({ length: n }, (_, i) => bed.join(`G${i}`));
      bed.start(phones[0]);
      const sim = (bed.room as unknown as { sim: Simulation }).sim;
      expect(sim.agentIds.sort()).toEqual(phones.map((p) => p.last('match')!.sheep!).sort());
      expect(phones[0].snaps.at(-1)!.agentsAlive).toBe(n);
      expect(sim.sheep.length).toBe(50);
    }
  });

  it('chi esce non viene sostituito: la sua pecora torna nel gregge e nei risultati resta il nome', () => {
    const bed = new Bed();
    const [a, b, c] = ['Anna', 'Bruno', 'Carla'].map((n) => bed.join(n));
    bed.start(a);
    const sb = b.last('match')!.sheep!;
    const sim = (bed.room as unknown as { sim: Simulation }).sim;
    sim.triggerPanic('thunder');
    bed.alive.delete(b);
    b.tell({ t: 'leave' });
    const from = { x: sim.sheep[sb].x, z: sim.sheep[sb].z };
    let moved = 0;
    bed.run(10, () => (moved = Math.max(moved, Math.hypot(sim.sheep[sb].x - from.x, sim.sheep[sb].z - from.z))));
    expect(moved).toBeGreaterThan(1);
    expect(a.room.phase).toBe('playing');
    expect(a.snaps.at(-1)!.sheep[sb].alive).toBe(true);
    bed.alive.delete(c);
    c.tell({ t: 'leave' });
    bed.run(0.5);
    const end = a.last('end')!;
    expect(end.reason).toBe('last-standing');
    expect(end.agents.map((x) => [x.name, x.left, x.winner])).toEqual([['Anna', false, true], ['Bruno', true, false], ['Carla', true, false]]);
  });

  it('se tutte le persone se ne vanno la partita finisce', () => {
    const { bed, a, b } = playing();
    for (const p of [a, b]) {
      bed.alive.delete(p);
      p.tell({ t: 'leave' });
    }
    bed.run(1);
    expect(bed.room.phase).toBe('lobby');
  });

  it('la morte di una persona non chiude la partita; alla fine si scoprono i nomi', () => {
    const bed = new Bed(5);
    const [a, b, c] = ['Anna', 'Bruno', 'Carla'].map((n) => bed.join(n));
    bed.start(a);
    const [sa, sb, sc] = [a, b, c].map((p) => p.last('match')!.sheep!);
    const sim = (bed.room as unknown as { sim: Simulation }).sim;
    const kill = (id: number, by: number) => {
      sim.sheep[id].alive = false;
      sim.sheep[id].deathTime = sim.time;
      sim.sheep[by].agent!.kills++;
      sim.sheep[by].agent!.victims.push(id);
    };
    kill(sb, sa);
    bed.run(0.5);
    expect(a.room.phase).toBe('playing');
    // Tutti vedono subito chi è caduto, ma non quale pecora fosse.
    for (const p of [a, b]) expect(p.room.players.map((q) => [q.name, q.out])).toEqual([['Anna', false], ['Bruno', true], ['Carla', false]]);
    expect(a.room.players.some((q) => 'sheep' in q)).toBe(false);
    // Tutti vedono di che colore era chi è stato eliminato, e da chi.
    const colors = a.room.players.map((q) => q.color);
    for (const p of [a, b, c]) expect(p.room.players.map((q) => q.loot)).toEqual([[colors[1]], [], []]);
    kill(sc, sa);
    bed.run(0.5);
    const end = b.last('end')!;
    expect(end.reason).toBe('last-standing');
    expect(end.agents.length).toBe(3);
    expect(end.agents.find((x) => x.winner)!.loot).toEqual([colors[1], colors[2]]);
    expect(end.agents.find((x) => x.winner)!.name).toBe('Anna');
    expect(end.agents.find((x) => x.you)!.name).toBe('Bruno');
    expect(a.room.phase).toBe('lobby');
    expect(a.room.players.some((q) => q.out || q.loot.length > 0)).toBe(false);
  });

  it('solo chi è stato eliminato riceve gli agenti rimasti, anche se si ricollega', () => {
    const bed = new Bed(5);
    const [a, b, c, d] = ['Anna', 'Bruno', 'Carla', 'Dario'].map((n) => bed.join(n));
    bed.start(a);
    const late = bed.join('Tardi');
    const [sa, sb, sc, sd] = [a, b, c, d].map((p) => p.last('match')!.sheep!);
    const color = (n: string) => a.room.players.find((p) => p.name === n)!.color;
    const sim = (bed.room as unknown as { sim: Simulation }).sim;
    bed.run(0.5);
    for (const p of [a, b, c, d, late]) expect(p.last('agents')).toBeUndefined();
    sim.sheep[sb].alive = false;
    bed.run(0.5);
    const left = [{ sheep: sa, color: color('Anna') }, { sheep: sc, color: color('Carla') }, { sheep: sd, color: color('Dario') }];
    expect(b.last('agents')!.agents).toEqual(left);
    b.drop();
    const b2 = bed.join('Bruno', b.token);
    expect(b2.last('agents')!.agents).toEqual(left);
    // Chi abbandona non è più un agente.
    d.tell({ t: 'leave' });
    expect(b2.last('agents')!.agents).toEqual(left.slice(0, 2));
    bed.run(0.5);
    for (const p of [a, c, late]) expect(p.raw.some((r) => r.includes('"agents"'))).toBe(false);
  });

  it('a tempo scaduto i fulmini abbattono solo pecore vere, poi si va a oltranza', () => {
    const { bed, a, b, sa, sb } = playing();
    const sim = (bed.room as unknown as { sim: Simulation }).sim;
    const { warning, waveEvery, perWave } = sim.cfg.storm;
    sim.deadline = 'lightning';
    const real = sim.sheep.length - 2;
    const events = () => a.messages.flatMap((m) => (m.t === 'ev' ? m.e : []));
    bed.run(sim.mode.duration - sim.time - 1);
    expect(events().some((e) => e.type === 'storm' || e.type === 'lightning')).toBe(false);
    bed.run(1 + warning + waveEvery - 0.5);
    expect(a.last('end')).toBeUndefined();
    expect(events().filter((e) => e.type === 'lightning')).toHaveLength(perWave);

    bed.run(Math.ceil(real / perWave - 1) * waveEvery);
    expect(events().filter((e) => e.type === 'lightning')).toHaveLength(real);
    expect(sim.sheep.filter((s) => s.alive).map((s) => s.id).sort()).toEqual([sa, sb].sort());
    expect(events().filter((e) => e.type === 'eliminated').every((e) => e.type === 'eliminated' && e.by === -1 && !e.wasAgent)).toBe(true);
    expect([sa, sb].map((id) => sim.sheep[id].agent!.innocentHits)).toEqual([0, 0]);

    // Le istantanee dicono chi è stato fulminato anche a chi si ricollega dopo.
    b.drop();
    const b2 = bed.join('Bruno', b.token);
    bed.run(120);
    expect(b2.snaps.at(-1)!.sheep.filter((s) => s.scorched)).toHaveLength(real);
    expect(events().filter((e) => e.type === 'final')).toHaveLength(1);
    expect(a.last('end')).toBeUndefined();
    b2.tell({ t: 'leave' });
    bed.run(0.2);
    expect(a.last('end')!.reason).toBe('last-standing');
  });

  it('con il vulcano tutti vedono gli stessi massi; che toccherà a lui si sa solo a tempo scaduto', () => {
    const { bed, a, b } = playing();
    const sim = (bed.room as unknown as { sim: Simulation }).sim;
    const { warning, flight, perWave, boltEvery } = sim.cfg.storm;
    sim.deadline = 'volcano';
    bed.run(sim.mode.duration - sim.time - 1);
    for (const p of [a, b]) {
      expect(p.snaps.every((s) => s.deadline === null)).toBe(true);
      expect(p.raw.some((r) => /volcano|lightning/.test(r))).toBe(false);
    }
    bed.run(1 + warning + flight + perWave * boltEvery + 0.3);
    const seen = [a, b].map((p) => p.messages.flatMap((m) => (m.t === 'ev' ? m.e : [])).filter((e) => e.type === 'rock' || e.type === 'impact' || e.type === 'storm'));
    expect(seen[0]).toEqual(seen[1]);
    expect(seen[0].filter((e) => e.type === 'rock')).toHaveLength(perWave);
    expect(seen[0].filter((e) => e.type === 'impact')).toHaveLength(perWave);
    // Chi si ricollega a eruzione iniziata trova il vulcano acceso.
    b.drop();
    const b2 = bed.join('Bruno', b.token);
    bed.run(0.5);
    expect(b2.snaps.at(-1)!.deadline).toBe('volcano');
    expect(b2.snaps.at(-1)!.sheep.filter((s) => s.scorched)).toHaveLength(perWave);
  });

  it('durante i fulmini vince subito chi resta l’ultimo agente', () => {
    const { bed, a, b, sa } = playing();
    const sim = (bed.room as unknown as { sim: Simulation }).sim;
    bed.run(sim.mode.duration - sim.time + 12);
    expect(a.last('end')).toBeUndefined();
    b.tell({ t: 'leave' });
    bed.run(0.2);
    expect(a.last('end')!.reason).toBe('last-standing');
    expect(a.last('end')!.agents.find((x) => x.winner)!.sheep).toBe(sa);
  });

  it('mirare e sparare funziona anche se lo sparo arriva un attimo prima della pistola pronta', () => {
    const { bed, a, sa } = playing();
    a.tell(still(1, FLAG.aim));
    bed.run(0.5);
    a.tell(still(16, FLAG.aim | FLAG.fire));
    bed.run(0.5);
    const fired = () => a.messages.flatMap((m) => (m.t === 'ev' ? m.e : [])).filter((e) => e.type === 'shot' && e.id === sa).length;
    expect(fired()).toBe(1);
    bed.run(1.5);
    expect(fired()).toBe(1);
  });

  it('il colpo va dove puntava il mirino quando si è sparato, anche se parte un attimo dopo', () => {
    const { bed, a, sa } = playing();
    const s = (bed.room as unknown as { sim: Simulation }).sim.sheep[sa];
    a.tell(still(1, FLAG.aim));
    bed.run(0.5);
    a.tell({ ...still(16, FLAG.aim | FLAG.fire), a: 1, h: 2, o: [s.x + 1, 1.6, s.z] });
    a.tell({ ...still(17, FLAG.aim), a: -2, h: 2, o: [s.x + 1, 1.6, s.z] });
    bed.run(0.5);
    const shot = a.messages.flatMap((m) => (m.t === 'ev' ? m.e : [])).find((e) => e.type === 'shot' && e.id === sa);
    if (shot?.type !== 'shot') throw new Error('nessun colpo');
    expect(Math.atan2(shot.tx - shot.x - 1, shot.tz - shot.z)).toBeCloseTo(1, 1);
    expect(shot.ty).toBeGreaterThan(1.6);
  });

  it('un colpo ben mirato arriva da un capo all\'altro del pascolo', () => {
    const { bed, a, sa, sb } = playing();
    const sim = (bed.room as unknown as { sim: Simulation }).sim;
    sim.world.boxes.length = 0;
    sim.world.trees.length = 0;
    for (const s of sim.sheep) if (s.id !== sa && s.id !== sb) s.alive = false;
    const place = () => {
      Object.assign(sim.sheep[sa], { x: -26, z: -18, vx: 0, vz: 0 });
      Object.assign(sim.sheep[sb], { x: 26, z: 18, vx: 0, vz: 0 });
    };
    place();
    a.tell(still(1, FLAG.aim));
    bed.run(1);
    place();
    bed.run(0.1);
    const slope = (0.8 - 1.6) / Math.hypot(52, 36);
    a.tell({ ...still(35, FLAG.aim | FLAG.fire), a: Math.atan2(52, 36), h: slope, o: [-26, 1.6, -18], r: sim.time });
    bed.run(0.3);
    expect(a.messages.flatMap((m) => (m.t === 'ev' ? m.e : [])).find((e) => e.type === 'shot' && e.id === sa)).toMatchObject({ hitId: sb });
  });

  it('il salto premuto dal telefono parte una volta sola e lo vedono tutti', () => {
    const { bed, a, b, sa } = playing();
    const from = b.snaps.length;
    a.tell(still(1, FLAG.jump));
    bed.run(2);
    const phases = b.snaps.slice(from).map((s) => s.sheep[sa].jump);
    expect(Math.max(...phases)).toBeGreaterThan(0.7);
    expect(phases.at(-1)).toBe(0);
    const jumps = b.messages.flatMap((m) => (m.t === 'ev' ? m.e : [])).filter((e) => e.type === 'jump' && e.id === sa);
    expect(jumps.length).toBe(1);
  });

  it('il balletto chiesto dal telefono parte una volta sola e lo vedono tutti', () => {
    const { bed, a, b, sa } = playing();
    const from = b.snaps.length;
    a.tell(still(1, FLAG.dance));
    bed.run(2);
    const mid = b.snaps.slice(from).map((s) => s.sheep[sa].dance);
    expect(mid.at(-1)).toBeGreaterThan(0.4);
    bed.run(3);
    expect(b.snaps.at(-1)!.sheep.every((s) => s.dance === 0)).toBe(true);
  });

  it('gli oggetti rotti li vedono tutti, anche chi arriva o si ricollega dopo', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    const b = bed.join('Bruno');
    bed.start(a);
    expect(a.last('match')!.damage!.every((n) => n === 0)).toBe(true);
    const damaged = (p: Phone) => p.messages.flatMap((m) => (m.t === 'ev' ? m.e : [])).filter((e) => e.type === 'damage');
    // Contro il recinto, con lo sguardo verso fuori: nessuna pecora in mezzo.
    const sim = (bed.room as unknown as { sim: Simulation }).sim;
    const x = sim.world.halfW - 1;
    Object.assign(sim.sheep[a.last('match')!.sheep!], { x, z: 6, px: x, pz: 6 });
    a.tell({ ...still(1, FLAG.aim), y: Math.PI / 2, a: Math.PI / 2 });
    bed.run(0.8);
    a.tell({ ...still(25, FLAG.aim | FLAG.fire), y: Math.PI / 2, a: Math.PI / 2 });
    bed.run(0.2);
    const seen = damaged(b);
    expect(seen.length).toBeGreaterThan(0);
    expect(damaged(a)).toEqual(seen);
    const late = bed.join('Carla');
    for (const e of seen) if (e.type === 'damage') expect(late.last('match')!.damage![e.prop]).toBeGreaterThanOrEqual(e.hits);
  });

  it('chi manda troppi messaggi viene scollegato', () => {
    const { bed, a } = playing();
    for (let i = 0; i < 400; i++) a.tell(still(i));
    expect(a.closed).toBe(4002);
    expect(bed.room.phase).toBe('playing');
  });
});

describe('stanza riempita con i bot', () => {
  const simOf = (bed: Bed) => (bed.room as unknown as { sim: Simulation }).sim;
  function filled(names: string[], seed = 77) {
    const bed = new Bed(seed);
    const phones = names.map((n) => bed.join(n));
    phones[0].tell({ t: 'fill', on: true });
    bed.start(phones[0]);
    return { bed, phones };
  }

  it('all’inizio è spenta; la cambia solo l’host, prima di partire, e resta dopo uno spegnimento', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    const b = bed.join('Bruno');
    expect(a.room.fill).toBe(false);
    b.tell({ t: 'fill', on: true });
    a.tell({ t: 'fill', on: 'si' });
    expect(a.room.fill).toBe(false);
    a.tell({ t: 'fill', on: true });
    expect(b.room.fill).toBe(true);
    expect(new Room('ABCDE', { random32: () => 1, token: () => 'x' }, bed.now, bed.room.save()).save().fill).toBe(true);
    bed.start(a);
    a.tell({ t: 'fill', on: false });
    expect(simOf(bed).agentIds).toHaveLength(NET.maxPlayers);
    expect(a.room.fill).toBe(true);
  });

  it('i bot occupano i posti liberi, con nome e colore propri, e a fine partita se ne vanno', () => {
    const { bed, phones: [a, b] } = filled(['Anna', 'Bruno']);
    const bots = a.room.players.filter((p) => p.bot !== undefined);
    expect(bots).toHaveLength(NET.maxPlayers - 2);
    expect(new Set(bots.map((p) => p.bot)).size).toBe(bots.length);
    expect(new Set(a.room.players.map((p) => p.color)).size).toBe(NET.maxPlayers);
    expect(new Set(a.room.players.map((p) => p.id)).size).toBe(NET.maxPlayers);
    // Chi arriva dopo entra lo stesso e aspetta la prossima.
    const late = bed.join('Carla');
    expect(late.last('match')!.sheep).toBe(null);
    bed.run(20);
    // Il client non sa quale pecora sia di un bot.
    for (const p of [a, b]) {
      expect(p.raw.some((r) => /role|seed|brain|"agents"/.test(r))).toBe(false);
      for (const m of p.messages) if (m.t === 'room') for (const q of m.players) expect('sheep' in q).toBe(false);
    }
    const sim = simOf(bed);
    for (const s of sim.sheep) if (s.agent && s.id !== a.last('match')!.sheep) s.alive = false;
    bed.run(0.2);
    const end = a.last('end')!;
    expect(end.agents).toHaveLength(NET.maxPlayers);
    expect(end.agents.filter((x) => x.bot !== undefined)).toHaveLength(NET.maxPlayers - 2);
    expect(end.rushed).toBe(false);
    expect(a.room.players.map((p) => p.name)).toEqual(['Anna', 'Bruno', 'Carla']);
  });

  it('con i bot si parte anche da soli, e una persona rimasta sola continua a giocare', () => {
    const { bed, phones: [a] } = filled(['Anna']);
    expect(a.room.phase).toBe('playing');
    expect(a.snaps.at(-1)!.agentsAlive).toBe(NET.maxPlayers);
    const two = filled(['Anna', 'Bruno']);
    two.phones[1].tell({ t: 'leave' });
    two.bed.run(1);
    expect(two.phones[0].room.phase).toBe('playing');
    expect(bed.room.phase).toBe('playing');
  });

  it('i bot giocano davvero: si muovono e prima o poi sparano', () => {
    const { bed, phones: [a] } = filled(['Anna']);
    const sa = a.last('match')!.sheep!;
    bed.run(150);
    const shots = a.messages.flatMap((m) => (m.t === 'ev' ? m.e : [])).filter((e) => e.type === 'shot' && e.id !== sa);
    expect(shots.length).toBeGreaterThan(0);
  });

  it('eliminate tutte le persone, l’host può saltare ai risultati; prima no', () => {
    const { bed, phones: [a, b] } = filled(['Anna', 'Bruno']);
    const sim = simOf(bed);
    const out = (p: Phone) => {
      sim.sheep[p.last('match')!.sheep!].alive = false;
      bed.run(0.2);
    };
    out(a);
    a.tell({ t: 'skip' });
    expect(a.room.rush).toBe(false);
    out(b);
    expect(b.last('agents')!.agents).toHaveLength(NET.maxPlayers - 2);
    b.tell({ t: 'skip' });
    expect(a.room.rush).toBe(false);
    a.tell({ t: 'skip' });
    expect(b.room.rush).toBe(true);
    const snaps = a.snaps.length;
    const before = a.messages.length;
    bed.run(30);
    expect(a.snaps.length).toBe(snaps);
    // Nel frattempo non si vede niente: arrivano solo i risultati e poi la stanza.
    expect(a.messages.slice(before).filter((m) => m.t !== 'pong').map((m) => m.t).slice(0, 2)).toEqual(['end', 'room']);
    expect(a.last('end')!.rushed).toBe(true);
    expect(a.last('end')!.agents.find((x) => x.winner)?.bot).toBeTypeOf('number');
    expect(a.room).toMatchObject({ phase: 'lobby', rush: false });
  });

  it('a partita finita la stanza ha il film, mai prima', () => {
    const { bed, phones: [a] } = filled(['Anna', 'Bruno']);
    bed.run(3);
    expect(bed.room.film).toBeNull();
    const sim = simOf(bed);
    const mine = a.last('match')!.sheep!;
    for (const s of sim.sheep) if (s.agent && s.id !== mine) s.alive = false;
    bed.run(0.2);
    expect(a.last('end')!.film).toBe(true);
    const film = decodeFilm(encodeFilm(bed.room.film!))!;
    expect(film.source).toBe('online');
    expect(film.agents.find((x) => x.winner)).toMatchObject({ name: 'Anna', sheep: mine, alive: true });
    expect(film.agents.map((x) => x.name).sort().slice(-2)).toEqual(['Anna', 'Bruno']);
    expect(film.agents.filter((x) => x.bot !== undefined)).toHaveLength(NET.maxPlayers - 2);
    expect(film.times[film.times.length - 1]).toBeGreaterThan(3);
  });

  it('se tutte le persone se ne vanno i bot non tengono occupato il server', () => {
    const { bed, phones } = filled(['Anna', 'Bruno']);
    for (const p of phones) {
      bed.alive.delete(p);
      p.tell({ t: 'leave' });
    }
    bed.run(30);
    expect(bed.room.phase).toBe('lobby');
    expect(bed.room.busy).toBe(false);
  });
});

describe('rete e previsione', () => {
  it('lo sparo tiene conto di dove si vedeva il bersaglio', () => {
    const shoot = (rewind: number): boolean => {
      const cfg = cloneConfig();
      const mode = new OnlineMode(240, 2);
      const sim = new Simulation({ seed: 3, config: cfg, mode, scheduledEvents: false, historySeconds: NET.maxRewind });
      const [me, other] = mode.humanIds;
      for (const s of sim.sheep) if (s.id !== me && s.id !== other) s.alive = false;
      Object.assign(sim.sheep[me], { x: -16, z: -8 });
      Object.assign(sim.sheep[other], { x: -20, z: 0 });
      const run = { ...emptyCommand(other), moveX: 1, run: true };
      const aim = { ...emptyCommand(me), aim: true };
      const seen: { x: number; z: number }[] = [];
      for (let i = 0; i < 30; i++) {
        sim.step([aim, run]);
        seen.push({ x: sim.sheep[other].x, z: sim.sheep[other].z });
      }
      const past = seen[seen.length - 1 - 9];
      const yaw = Math.atan2(past.x - sim.sheep[me].x, past.z - sim.sheep[me].z);
      sim.step([{ ...aim, fire: true, aimYaw: yaw, rewind }, run]);
      return !sim.sheep[other].alive;
    };
    expect(shoot(0.3)).toBe(true);
    expect(shoot(0)).toBe(false);
  });

  it('il movimento previsto coincide con quello del server', () => {
    const cfg = cloneConfig();
    const mode = new OnlineMode(240, 2);
    const sim = new Simulation({ seed: 8, config: cfg, mode, scheduledEvents: false });
    const me = mode.humanIds[0];
    for (const s of sim.sheep) if (s.id !== me) Object.assign(s, { x: 26, z: 9 + (s.id % 8) });
    const s = sim.sheep[me];
    Object.assign(s, { x: -20, z: 0, vx: 0, vz: 0 });
    const b: Body = { x: s.x, z: s.z, vx: 0, vz: 0, yaw: s.yaw, ...newJump() };
    let worst = 0;
    let rolls = 0;
    for (let i = 0; i < 300; i++) {
      const moveX = Math.sin(i / 25);
      const moveZ = Math.cos(i / 40);
      const run = i % 90 < 40;
      // Salta da camminata e in corsa, e a volte lo chiede quando non può.
      const jump = i % 25 === 0 || i % 60 === 0;
      sim.step([{ ...emptyCommand(me, 0.5), moveX, moveZ, run, jump }]);
      if (s.jumpT === 0 && s.jumpRoll) rolls++;
      predictStep(b, { moveX, moveZ, run, jump, aiming: false, lookYaw: 0.5 }, [], sim.world, cfg, sim.dt);
      worst = Math.max(worst, Math.hypot(b.x - s.x, b.z - s.z));
    }
    expect(rolls).toBeGreaterThan(1);
    expect(worst).toBeLessThan(0.01);
    expect(Math.abs(b.yaw - s.yaw)).toBeLessThan(0.01);
  });

  it('TOSA arriva al server, e gli altri vedono gli occhiali solo a tosatura finita', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    const b = bed.join('Bruno');
    bed.start(a);
    const sim = (bed.room as unknown as { sim: Simulation }).sim;
    const [me, he] = [a, b].map((p) => sim.sheep[p.last('match')!.sheep!]);
    for (const s of sim.sheep) if (s !== me && s !== he) s.alive = false;
    Object.assign(me, { x: -20, z: 0, yaw: Math.PI / 2, vx: 0, vz: 0 });
    Object.assign(he, { x: -18.6, z: 0, yaw: Math.PI / 2, headYaw: 0, vx: 0, vz: 0 });
    he.agent!.lookYaw = Math.PI / 2;
    const cmd = (p: Phone, f: number, s: number): void => p.tell({ t: 'cmd', s, x: 0, z: 0, f, y: Math.PI / 2, p: 0, a: 0, h: 0, r: sim.time });
    cmd(b, 0, 0);
    cmd(a, FLAG.shear, 1);
    bed.run(0.2);
    expect(me.shearing).toBe(he.id);
    cmd(a, 0, 2);
    cmd(b, 0, 3);
    bed.run(2);
    expect(b.snaps.at(-1)!.sheep[he.id].unmasked).toBe(false);
    cmd(a, 0, 4);
    cmd(b, 0, 5);
    bed.run(1.2);
    expect(he.shear).toBeGreaterThanOrEqual(1);
    expect(a.snaps.at(-1)!.sheep[he.id].unmasked).toBe(true);
    expect(me.shearing).toBe(-1);
  });

  it('PRENDI e LANCIA arrivano al server, e chi è preso non sa altro che ciò che si vede', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    const b = bed.join('Bruno');
    bed.start(a);
    const sim = (bed.room as unknown as { sim: Simulation }).sim;
    const [me, he] = [a, b].map((p) => sim.sheep[p.last('match')!.sheep!]);
    for (const s of sim.sheep) if (s !== me && s !== he) s.alive = false;
    Object.assign(me, { x: -20, z: 0, yaw: Math.PI / 2, vx: 0, vz: 0 });
    Object.assign(he, { x: -18.7, z: 0, vx: 0, vz: 0 });
    let s = 0;
    const cmd = (p: Phone, f: number): void => p.tell({ t: 'cmd', s: s++, x: 0, z: 0, f, y: Math.PI / 2, p: 0, a: 0, h: 0, r: sim.time });
    cmd(a, FLAG.grab);
    bed.run(0.1);
    expect(me.carrying).toBe(he.id);
    // Un solo tocco non basta anche per lanciare.
    bed.run(2);
    expect(me.carrying).toBe(he.id);
    cmd(b, FLAG.aim | FLAG.fire);
    bed.run(0.5);
    expect(he.agent!.aimT).toBe(0);
    expect(b.snaps.at(-1)!.sheep[me.id].carrying).toBe(he.id);
    cmd(a, FLAG.grab);
    bed.run(0.1);
    expect(me.carrying).toBe(-1);
    expect(he.toss).toBeGreaterThan(1);
    // Nessun messaggio dice che la pecora presa è una persona.
    const seen = a.messages.filter((m) => m.t === 'ev').flatMap((m) => (m.t === 'ev' ? m.e : [])).filter((e) => e.type === 'grab' || e.type === 'throw');
    expect(seen.length).toBe(2);
    expect(JSON.stringify(seen)).not.toMatch(/agent|role|name/i);
  });

  it('i tocchi per divincolarsi arrivano al server, e solo chi è in braccio vede quanto gli manca', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    const b = bed.join('Bruno');
    bed.start(a);
    const sim = (bed.room as unknown as { sim: Simulation }).sim;
    const [me, he] = [a, b].map((p) => sim.sheep[p.last('match')!.sheep!]);
    for (const s of sim.sheep) if (s !== me && s !== he) s.alive = false;
    Object.assign(me, { x: -20, z: 0, yaw: Math.PI / 2, vx: 0, vz: 0 });
    Object.assign(he, { x: -18.7, z: 0, vx: 0, vz: 0 });
    let s = 0;
    const cmd = (p: Phone, f: number): void => p.tell({ t: 'cmd', s: s++, x: 0, z: 0, f, y: Math.PI / 2, p: 0, a: 0, h: 0, r: sim.time });
    cmd(a, FLAG.grab);
    bed.run(1);
    for (let i = 0; i < 8; i++) {
      cmd(b, FLAG.struggle);
      bed.run(0.15);
    }
    expect(b.snaps.at(-1)!.freed).toBeGreaterThan(0.2);
    expect(Math.max(...a.snaps.map((n) => n.freed))).toBe(0);
    for (let i = 0; i < 20 && me.carrying >= 0; i++) {
      cmd(b, FLAG.struggle);
      bed.run(0.15);
    }
    expect(me.carrying).toBe(-1);
    expect(he.alive).toBe(true);
  });

  it('le istantanee si interpolano senza salti', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    bed.join('Bruno');
    bed.start(a);
    bed.run(20);
    const w = new NetWorld(cloneConfig(), 50);
    let i = 0;
    let worst = 0;
    let before: { x: number; z: number }[] | null = null;
    for (let f = 0; f < 60 * 15; f++) {
      if (f % 4 === 0) w.push(a.snaps[i++]);
      w.update(1 / 60);
      const now = w.sheep.map((s) => ({ x: s.x, z: s.z }));
      if (before && f > 30) now.forEach((p, k) => (worst = Math.max(worst, Math.hypot(p.x - before![k].x, p.z - before![k].z))));
      before = now;
    }
    expect(worst).toBeLessThan(0.25);
  });

  it('se la rete tace nessuna pecora cammina sul posto', () => {
    const bed = new Bed();
    const a = bed.join('Anna');
    bed.join('Bruno');
    bed.start(a);
    bed.run(20);
    const w = new NetWorld(cloneConfig(), 50);
    const speeds = (): number => Math.max(...w.sheep.map((s) => Math.hypot(s.vx, s.vz)));
    let i = 0;
    let fastest = 0;
    for (let f = 0; f < 60 * 10; f++) {
      if (f % 4 === 0) w.push(a.snaps[i++]);
      w.update(1 / 60);
      fastest = Math.max(fastest, speeds());
    }
    expect(fastest).toBeGreaterThan(0.3);
    for (let f = 0; f < 60 * 3; f++) w.update(1 / 60);
    expect(speeds()).toBe(0);
  });

  it('il QR contiene link lunghi e rifiuta quelli troppo lunghi', () => {
    expect(qrMatrix('https://sheep-agents.example.workers.dev/r/ABCDE').length).toBe(33);
    expect(() => qrMatrix('x'.repeat(200))).toThrow();
  });
});
