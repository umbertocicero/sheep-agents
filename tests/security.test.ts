import { describe, expect, it } from 'vitest';
import { checkOrigin, checkYaw } from '../server/aim';
import { Guard, LIMITS, guardKey, sameSite } from '../server/guard';
import { Room, type Conn } from '../server/room';
import { FLAG, NET, cleanName, uniqueName, type RoomInfo, type ServerMessage } from '../src/net/protocol';
import { cloneConfig } from '../src/config';
import type { Simulation } from '../src/sim/simulation';

const cfg = cloneConfig();

class Client implements Conn {
  messages: ServerMessage[] = [];
  closed: number | null = null;
  send(d: string | ArrayBuffer): void {
    if (typeof d === 'string') this.messages.push(JSON.parse(d) as ServerMessage);
  }
  close(code: number): void {
    this.closed ??= code;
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
  private n = 0;
  room = new Room('ABCDE', { random32: () => 77 + this.n++, token: () => `segreto-${this.n++}` }, this.now);
  readonly live = new Set<Client>();

  get sim(): Simulation {
    return (this.room as unknown as { sim: Simulation }).sim;
  }

  tell(c: Client, m: object): void {
    this.room.receive(c, JSON.stringify(m), this.now);
  }

  join(name: string, token?: string, from?: string): Client {
    const c = new Client();
    this.room.attach(c, this.now, from);
    this.tell(c, { t: 'hello', name, token });
    this.live.add(c);
    return c;
  }

  run(seconds: number, each?: () => void): void {
    for (let i = 0; i < Math.round(seconds * 30); i++) {
      this.now += 1000 / 30;
      if (i % 30 === 0) for (const c of this.live) this.tell(c, { t: 'ping' });
      each?.();
      this.room.update(this.now);
    }
  }

  play(...names: string[]): Client[] {
    const all = names.map((n) => this.join(n));
    this.tell(all[0], { t: 'start' });
    this.run(NET.countdown + 0.2);
    return all;
  }
}

const cmd = (m: object) => ({ t: 'cmd', s: 1, x: 0, z: 0, f: 0, y: 0, p: 0, a: 0, h: 0, r: 0, ...m });

describe('comandi truccati', () => {
  it('chiedendo più velocità si va come tutti gli altri', () => {
    const bed = new Bed();
    const [a] = bed.play('Anna', 'Bruno');
    const s = bed.sim.sheep[a.last('match')!.sheep!];
    let fastest = 0;
    let at = { x: s.x, z: s.z };
    bed.run(4, () => {
      bed.tell(a, cmd({ x: 1e6, z: 1e6, f: FLAG.run }));
      fastest = Math.max(fastest, Math.hypot(s.x - at.x, s.z - at.z) * 30);
      at = { x: s.x, z: s.z };
    });
    expect(fastest).toBeGreaterThan(cfg.flock.runSpeed * 0.5);
    // Le altre pecore possono dare una spinta.
    expect(fastest).toBeLessThan(cfg.flock.runSpeed * 1.6);
  });

  it('chiedendo di sparare a ogni istante non si supera il ritmo della pistola', () => {
    const bed = new Bed();
    const [a] = bed.play('Anna', 'Bruno');
    const s = bed.sim.sheep[a.last('match')!.sheep!];
    bed.run(4, () => bed.tell(a, cmd({ f: FLAG.aim | FLAG.fire, h: 5 })));
    expect(s.agent!.shotsFired).toBeGreaterThan(3);
    expect(s.agent!.shotsFired).toBeLessThanOrEqual(Math.ceil((4 - cfg.agent.drawTime) / cfg.agent.fireCooldown));
  });

  it('il colpo onesto resta identico; quello da oltre un ostacolo torna indietro lungo la stessa linea', () => {
    const s = { x: 10, z: -4 };
    for (const yaw of [0, 1, -2.5]) {
      // Un metro di lato, con un po' di ritardo della rete.
      const honest = { x: s.x + Math.cos(yaw) + 0.3 * Math.sin(yaw), y: 1.6, z: s.z - Math.sin(yaw) + 0.3 * Math.cos(yaw) };
      expect(checkOrigin(s, honest, yaw, -0.1)).toBe(honest);
      const far = { x: honest.x + 2.5 * Math.sin(yaw), y: 1.35, z: honest.z + 2.5 * Math.cos(yaw) };
      const back = checkOrigin(s, far, yaw, -0.1)!;
      expect((back.x - s.x) * Math.sin(yaw) + (back.z - s.z) * Math.cos(yaw)).toBeCloseTo(0.6);
      expect((back.x - far.x) * Math.cos(yaw) - (back.z - far.z) * Math.sin(yaw)).toBeCloseTo(0);
      expect(back.y).toBeCloseTo(1.35 + 2.2 * 0.1);
    }
    const aside = checkOrigin(s, { x: 50, y: 9, z: -4 }, 0, 0)!;
    expect(aside.x - s.x).toBeLessThan(2);
    expect(aside.y).toBeLessThan(3);
    expect(checkOrigin(s, null, 0, 0)).toBe(null);
  });

  it('non si spara alle spalle guardando avanti', () => {
    expect(checkYaw(3.1, 0)).toBe(0);
    expect(checkYaw(1.5, 0)).toBe(1.5);
    expect(checkYaw(-3.1, 3.1)).toBe(-3.1);
  });
});

describe('raffiche di messaggi', () => {
  it('dopo un vuoto di rete i messaggi arretrati valgono tutti', () => {
    const bed = new Bed();
    const [a] = bed.play('Anna', 'Bruno');
    bed.run(1);
    for (let i = 0; i < 70; i++) bed.tell(a, cmd({ s: i }));
    bed.tell(a, cmd({ s: 99, f: FLAG.dance }));
    bed.run(0.5);
    expect(bed.sim.sheep[a.last('match')!.sheep!].dance).toBeGreaterThan(0);
    expect(a.closed).toBe(null);
  });

  it('anche i messaggi senza senso contano, e ricollegandosi non si ricomincia da capo', () => {
    const bed = new Bed();
    const [a] = bed.play('Anna', 'Bruno');
    for (let i = 0; i < 30; i++) bed.room.receive(a, 'x'.repeat(5000), bed.now);
    expect(a.closed).toBe(4002);
    const again = bed.join('Anna', a.last('joined')!.token);
    expect(again.last('match')!.sheep).toBe(a.last('match')!.sheep);
    bed.tell(again, cmd({}));
    expect(again.closed).toBe(4002);
    bed.live.delete(a);
    bed.run(5);
    const calm = bed.join('Anna', a.last('joined')!.token);
    bed.run(1);
    expect(calm.closed).toBe(null);
  });

  it('chi si collega senza presentarsi viene chiuso, e in tanti non occupano la stanza', () => {
    const bed = new Bed();
    const anna = bed.join('Anna');
    const mute = Array.from({ length: 40 }, () => new Client());
    for (const c of mute) bed.room.attach(c, bed.now);
    expect(mute.filter((c) => c.closed === null).length).toBeLessThanOrEqual(16);
    // Chi si presenta davvero entra lo stesso.
    expect(bed.join('Carla').closed).toBeNull();
    bed.run(11);
    expect(mute.every((c) => c.closed !== null)).toBe(true);
    bed.tell(mute[0], { t: 'hello', name: 'Tardi' });
    expect(anna.room.players.length).toBe(2);
    expect(bed.join('Bruno').room.players.length).toBe(3);
  });
});

describe('pagina dimenticata aperta', () => {
  it('dopo mezz\'ora senza fare niente ci si scollega, e si può tornare', () => {
    const bed = new Bed();
    const anna = bed.join('Anna');
    const token = anna.last('joined')!.token;
    const wait = (s: number): void => {
      for (let i = 0; i < s; i++) {
        bed.now += 1000;
        bed.tell(anna, { t: 'ping' });
        bed.room.update(bed.now);
      }
    };
    wait(NET.lobbyIdle - 60);
    bed.tell(anna, { t: 'fill', on: true });
    wait(NET.lobbyIdle - 60);
    expect(anna.closed).toBeNull();
    wait(120);
    expect(anna.last('error')?.code).toBe('idle');
    expect(bed.room.people).toBe(0);
    expect(bed.join('Anna', token).room.players).toHaveLength(1);
  });
});

describe('andare e venire apposta', () => {
  it('la pecora si muove da sola solo per un certo tempo in tutta la partita', () => {
    const bed = new Bed();
    const [, b] = bed.play('Anna', 'Bruno', 'Carla', 'Dino');
    const { token } = b.last('joined')!;
    const { sheep } = b.last('match')!;
    bed.live.delete(b);
    let rounds = 0;
    let now = b;
    for (; rounds < 10; rounds++) {
      bed.run(28);
      now = bed.join('Bruno', token);
      bed.live.delete(now);
      if (now.last('match')!.sheep === null) break;
      expect(now.last('match')!.sheep).toBe(sheep);
    }
    expect(rounds).toBe(4);
    expect(bed.sim.sheep[sheep!].agent).toBe(null);
  });
});

describe('nomi', () => {
  it('niente accenti impilati né lettere vuote', () => {
    expect([...cleanName(`Z${'\u0321'.repeat(12)}oe`)].length).toBeLessThanOrEqual(5);
    for (const blank of ['\u3164\u3164', '\u115f', '\u2800']) expect(cleanName(blank)).toBe('');
    expect(cleanName('A\u202eb')).toBe('A b');
    expect(cleanName('Niccolò 🐑')).toBe('Niccolò 🐑');
    expect(cleanName('नमस्ते')).toBe('नमस्ते');
  });

  it('due persone non possono avere lo stesso nome', () => {
    expect(uniqueName('Anna', ['Bruno'])).toBe('Anna');
    expect(uniqueName('anna', ['Anna', 'Anna 2'])).toBe('anna 3');
    expect([...uniqueName('a'.repeat(16), ['a'.repeat(16)])].length).toBe(16);
    const bed = new Bed();
    const a = bed.join('Anna');
    const b = bed.join('ANNA');
    expect(a.room.players.map((p) => p.name)).toEqual(['Anna', 'ANNA 2']);
    expect(bed.join('Anna', a.last('joined')!.token).room.players[0].name).toBe('Anna');
    expect(bed.join('Anna', b.last('joined')!.token).room.players[1].name).toBe('Anna 2');
  });

  it('a partita in corso il nome non cambia', () => {
    const bed = new Bed();
    const [a, b] = bed.play('Anna', 'Bruno');
    bed.join('Carlo', b.last('joined')!.token);
    expect(a.room.players.map((p) => p.name)).toEqual(['Anna', 'Bruno']);
  });
});

describe('limiti per indirizzo', () => {
  it('chi prova codici a caso si ferma presto, anche con tutti i tentativi insieme, e più tardi può riprovare', () => {
    const g = new Guard();
    expect(Array.from({ length: 200 }, () => g.join(0)).filter(Boolean).length).toBe(LIMITS.miss.max);
    expect(g.join(LIMITS.miss.every - 1)).toBe(false);
    expect(g.join(LIMITS.miss.every)).toBe(true);
  });

  it('chi entra in stanze vere non si accorge dei limiti', () => {
    const g = new Guard();
    // Otto telefoni sullo stesso Wi-Fi che si ricollegano di continuo per mezz'ora.
    for (let t = 0; t < 1_800_000; t += 500) {
      expect(g.join(t)).toBe(true);
      g.found();
    }
  });

  it('i conti restano anche se il server si addormenta, poi si dimenticano', () => {
    const g = new Guard();
    for (let i = 0; i < LIMITS.miss.max; i++) g.join(i);
    const again = new Guard(JSON.parse(JSON.stringify(g.save())));
    expect(again.join(20_000)).toBe(false);
    expect(again.empty(20_000)).toBe(false);
    expect(again.empty(LIMITS.miss.every + 1000)).toBe(true);
  });

  it('le stanze create hanno un limite', () => {
    const g = new Guard();
    expect(Array.from({ length: 50 }, () => g.create(0)).filter(Boolean).length).toBe(LIMITS.create.max);
  });

  it('i film da condividere hanno un conto loro', () => {
    const g = new Guard();
    for (let i = 0; i < LIMITS.film.max; i++) expect(g.film(i)).toBe(true);
    expect(g.film(1000)).toBe(false);
    expect(g.create(1000)).toBe(true);
    expect(g.film(LIMITS.film.every + 2000)).toBe(true);
  });

  it('con IPv6 conta la rete di casa', () => {
    expect(guardKey('203.0.113.7')).toBe('203.0.113.7');
    expect(guardKey('2001:db8:0:12::1')).toBe(guardKey('2001:0DB8:0000:0012:aaaa:bbbb:cccc:dddd'));
    expect(guardKey('2001:db8::1')).toBe('2001:db8:0:0');
    expect(guardKey('2001:db8:0:13::1')).not.toBe(guardKey('2001:db8:0:12::1'));
  });

  it('accetta solo le pagine di questo sito', () => {
    expect(sameSite('https://gioco.dev', 'gioco.dev')).toBe(true);
    for (const o of [null, 'null', 'https://altro.dev', '']) expect(sameSite(o, 'gioco.dev')).toBe(false);
  });
});

describe('un intruso nella stanza', () => {
  const names = (c: Client): string[] => c.room.players.map((p) => p.name);
  const kick = (bed: Bed, by: Client, who: Client): void => bed.tell(by, { t: 'kick', id: who.room.you });

  it('l’host lo toglie, e non rientra né con il suo posto né da capo', () => {
    const bed = new Bed();
    const a = bed.join('Anna', undefined, '1.1.1.1');
    const b = bed.join('Bruno', undefined, '2.2.2.2');
    const x = bed.join('Xeno', undefined, '9.9.9.9');
    const { token } = x.last('joined')!;
    kick(bed, a, x);
    expect(x.last('error')?.code).toBe('kicked');
    expect(x.closed).toBe(4000);
    expect(names(b)).toEqual(['Anna', 'Bruno']);
    expect(bed.join('Xeno', token, '5.5.5.5').last('error')?.code).toBe('kicked');
    expect(bed.join('Altro', undefined, '9.9.9.9').last('error')?.code).toBe('kicked');
    expect(bed.join('Carla', undefined, '3.3.3.3').room.players).toHaveLength(3);
    // Il posto perso resta perso anche se il server riparte; la rete non si conserva.
    const saved = bed.room.save();
    expect(JSON.stringify(saved)).not.toContain('9.9.9.9');
    bed.room = new Room('ABCDE', { random32: () => 1, token: () => 'nuovo' }, bed.now, saved);
    expect(bed.join('Xeno', token).last('error')?.code).toBe('kicked');
  });

  it('sulla stessa rete dell’host gli amici possono ancora entrare', () => {
    const bed = new Bed();
    const a = bed.join('Anna', undefined, '1.1.1.1');
    const x = bed.join('Xeno', undefined, '1.1.1.1');
    kick(bed, a, x);
    expect(bed.join('Bruno', undefined, '1.1.1.1').room.players).toHaveLength(2);
    expect(bed.join('Xeno', x.last('joined')!.token, '1.1.1.1').last('error')?.code).toBe('kicked');
  });

  it('solo l’host, mai sé stesso, e mai chi sta giocando', () => {
    const bed = new Bed();
    const [a, b] = bed.play('Anna', 'Bruno');
    const late = bed.join('Xeno');
    kick(bed, b, late);
    kick(bed, a, a);
    kick(bed, a, b);
    bed.tell(a, { t: 'kick', id: 'x' });
    expect(names(a)).toEqual(['Anna', 'Bruno', 'Xeno']);
    kick(bed, a, late);
    expect(names(a)).toEqual(['Anna', 'Bruno']);
  });

  it('togliendo l’ultimo amico il conto alla rovescia si ferma', () => {
    const bed = new Bed();
    const [a, b] = [bed.join('Anna'), bed.join('Bruno')];
    bed.tell(a, { t: 'start' });
    kick(bed, a, b);
    expect(a.room.phase).toBe('lobby');
  });
});
