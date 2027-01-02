import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { FILM_HOURLY, FILM_KEEP, FILM_RE, FilmStore, SOLO_SAFE } from '../server/films';
import { cloneConfig } from '../src/config';
import { FilmRecorder, MAX_BYTES, decodeFilm, encodeFilm, frameAt, packFilm, unpackFilm, type Film } from '../src/film/film';
import { FilmWorld } from '../src/film/filmWorld';
import { damageAt, rowsAt, starAt } from '../src/film/reel';
import { LabMatch } from '../src/lab/labMatch';
import { digest } from '../src/sim/tape';
import old from './fixtures/film-v1.txt?raw';

/** Una partita vera di pochi secondi, con qualche fatto preparato apposta. */
function shoot(seconds = 20): { film: Film; m: LabMatch; seen: { time: number; x: number; z: number; alive: boolean }[][] } {
  const m = new LabMatch({ seed: 5, difficulty: 'medium', player: 'bot' });
  const r = new FilmRecorder(m.sim);
  const seen = [];
  const [a, b] = m.sim.agentIds;
  while (m.sim.time < seconds) {
    const events = m.step();
    if (m.sim.tick === 300) {
      m.sim.sheep[b].alive = false;
      events.push({ type: 'eliminated', id: b, by: a, wasAgent: true, x: 1, z: 2 }, { type: 'damage', prop: 0, hits: 2, x: 0, y: 1, z: 0, dx: 1, dz: 0 });
    }
    r.tick(events);
    if (m.sim.tick % 3 === 0) seen.push(m.sim.sheep.map((s) => ({ time: m.sim.time, x: s.x, z: s.z, alive: s.alive })));
  }
  const agents = m.sim.agentIds.map((sheep, i) => ({
    sheep, name: '', ...(i && { bot: i }), color: i, left: false, alive: m.sim.sheep[sheep].alive, winner: i === 0, loot: i ? [] : [1],
  }));
  return { film: r.finish({ source: 'solo', voices: 7, weather: 8, agents })!, m, seen };
}
const { film, m, seen } = shoot();
const bytes = encodeFilm(film);
/** Lo stesso film con l'intestazione cambiata. */
function forge(change: (h: Record<string, unknown>) => void): Uint8Array {
  const size = new DataView(bytes.buffer).getUint32(2, true);
  const h = JSON.parse(new TextDecoder().decode(bytes.subarray(6, 6 + size))) as Record<string, unknown>;
  change(h);
  const text = new TextEncoder().encode(JSON.stringify(h));
  const out = new Uint8Array(6 + text.length + bytes.length - 6 - size);
  out.set(bytes.subarray(0, 6));
  new DataView(out.buffer).setUint32(2, text.length, true);
  out.set(text, 6);
  out.set(bytes.subarray(6 + size), 6 + text.length);
  return out;
}

describe('film di una partita', () => {
  it('ridà ciò che si è visto, al centimetro', async () => {
    const again = (await unpackFilm((await packFilm(film))!))!;
    expect(again.data).toEqual(film.data);
    expect(again.agents).toEqual(film.agents);
    expect(again.events.map((x) => x.e)).toEqual(film.events.map((x) => x.e));
    seen.forEach((flock, i) => {
      const f = frameAt(again, i + 1);
      expect(f.time).toBeCloseTo(flock[0].time, 2);
      flock.forEach((s, id) => {
        expect(Math.abs(f.sheep[id].x - s.x)).toBeLessThan(0.006);
        expect(Math.abs(f.sheep[id].z - s.z)).toBeLessThan(0.006);
        expect(f.sheep[id].alive).toBe(s.alive);
      });
    });
  });

  it('registrare non cambia la partita', () => {
    const plain = new LabMatch({ seed: 5, difficulty: 'medium', player: 'bot' });
    const other = new LabMatch({ seed: 5, difficulty: 'medium', player: 'bot' });
    const r = new FilmRecorder(other.sim);
    for (let i = 0; i < 240; i++) {
      plain.step();
      r.tick(other.step());
    }
    expect(digest(other.sim)).toBe(digest(plain.sim));
  });

  it('pesa poco: una partita intera deve viaggiare in un attimo', async () => {
    const perSecond = (await packFilm(film))!.length / film.times[film.times.length - 1];
    expect(perSecond).toBeLessThan(1500);
  });

  it('un film condiviso con la prima versione si apre ancora', async () => {
    const f = (await unpackFilm(Uint8Array.from(atob(old.trim()), (c) => c.charCodeAt(0))))!;
    expect(f).not.toBeNull();
    expect(f.count).toBe(50);
    expect(f.events.length).toBeGreaterThan(0);
    const w = new FilmWorld(cloneConfig(), f, 15);
    expect(w.sheep.filter((s) => !s.alive)).toHaveLength(1);
  });

  it('rifiuta un film rotto o inventato', async () => {
    expect(decodeFilm(forge(() => undefined))).not.toBeNull();
    for (const cut of [0, 5, 40, bytes.length - 1]) expect(decodeFilm(bytes.slice(0, cut))).toBeNull();
    expect(decodeFilm(Uint8Array.from([...bytes, 0]))).toBeNull();
    const bad: ((h: Record<string, unknown>) => void)[] = [
      (h) => (h.count = 9), (h) => (h.count = 1e6), (h) => (h.frames = 1e9), (h) => (h.duration = 'x'), (h) => (h.agents = []),
      (h) => ((h.agents as { sheep: number }[])[0].sheep = 50), (h) => (h.events = {}), (h) => (h.source = 'altro'),
    ];
    for (const b of bad) expect(decodeFilm(forge(b))).toBeNull();
    expect(await unpackFilm(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('un archivio che si gonfia senza fine viene fermato', async () => {
    const zeros = new Blob([new Uint8Array(MAX_BYTES + 1)]).stream().pipeThrough(new CompressionStream('gzip'));
    const bomb = new Uint8Array(await new Response(zeros).arrayBuffer());
    expect(bomb.length).toBeLessThan(100_000);
    expect(await unpackFilm(bomb)).toBeNull();
  });

  it('chi manda un film da soli non può scriverci un testo, né eventi strani', () => {
    const f = decodeFilm(forge((h) => {
      (h.agents as { name: string }[])[0].name = 'insulto';
      h.events = [[100, { type: 'bleat', id: 999, x: 0, z: 0 }], [200, { type: 'futuro' }], [250, { type: 'constructor' }], [300, { type: 'bleat', id: 3, x: 0, z: 0, extra: 'x' }]];
    }))!;
    expect(f.agents[0].name).toBe('');
    expect(f.events.map((x) => x.e)).toEqual([{ type: 'bleat', id: 3, x: 0, z: 0 }]);
  });

  it('avanti e indietro: a ogni istante si vede il gregge di allora, e chi era già caduto non ricade', () => {
    const cfg = cloneConfig();
    const played = new FilmWorld(cfg, film, 0);
    for (let t = 0; t < 15; t += 1 / 60) played.update(1 / 60);
    const jumped = new FilmWorld(cfg, film, played.time);
    played.sheep.forEach((s, i) => {
      expect(jumped.sheep[i].x).toBeCloseTo(s.x, 6);
      expect(jumped.sheep[i].alive).toBe(s.alive);
    });
    const dead = m.sim.agentIds[1];
    expect(played.time - played.sheep[dead].deathTime).toBeCloseTo(5, 0);
    expect(jumped.time - jumped.sheep[dead].deathTime).toBeGreaterThan(10);
    const end = new FilmWorld(cfg, film, 1e9);
    end.update(5);
    expect(end.time).toBe(film.times[film.times.length - 1]);
    expect(end.time).toBe(end.latest!.time);
  });
});

describe('guardare un film', () => {
  const [a, b] = m.sim.agentIds;
  it('elenco, oggetti rotti e agente da seguire sono quelli di quell\'istante', () => {
    expect(rowsAt(film, 9).some((r) => r.out || r.loot.length)).toBe(false);
    expect(rowsAt(film, 11).find((r) => r.agent.sheep === b)!.out).toBe(true);
    expect(rowsAt(film, 11).find((r) => r.agent.sheep === a)!.loot).toEqual([1]);
    expect(damageAt(film, 9)).toEqual([]);
    expect(damageAt(film, 11)).toEqual([2]);
    expect(starAt(film, 0)).toBe(a);
    expect(starAt({ ...film, agents: film.agents.map((x) => ({ ...x, winner: x.sheep === b })) }, 11)).toBe(b);
  });
});

describe('archivio dei film', () => {
  const store = (space?: number, solo?: number, db = new DatabaseSync(':memory:')): FilmStore => {
    return new FilmStore({
      exec: (q, ...args) => {
        const rows = db.prepare(q).all(...args);
        return { toArray: () => rows };
      },
    }, space, solo);
  };
  const NOW = 1e12;
  const data = (n: number) => new Uint8Array(100).fill(n);

  it('conserva e ridà lo stesso film', () => {
    const s = store();
    expect(s.put('a', data(3), NOW)).toBe(true);
    expect(s.get('a', NOW)).toEqual(data(3));
    expect(s.get('b', NOW)).toBeNull();
    expect(FILM_RE.test('ABCDEFGHJK')).toBe(true);
    expect(FILM_RE.test('ABCDE')).toBe(false);
  });

  it('cancella chi non è guardato da tempo; ogni visita lo allunga', () => {
    const s = store();
    s.put('visto', data(1), NOW);
    s.put('solo', data(2), NOW);
    s.get('visto', NOW + FILM_KEEP / 2);
    s.put('nuovo', data(3), NOW + FILM_KEEP + 1000);
    expect(s.get('visto', NOW + FILM_KEEP + 1000)).not.toBeNull();
    expect(s.get('solo', NOW + FILM_KEEP + 1000)).toBeNull();
  });

  it('a spazio finito lascia il posto il meno guardato', () => {
    const s = store(250);
    s.put('a', data(1), NOW);
    s.put('b', data(2), NOW + 1);
    s.put('c', data(3), NOW + 2);
    expect([s.get('a', NOW), s.get('b', NOW), s.get('c', NOW)].map(Boolean)).toEqual([false, true, true]);
  });

  it('i film mandati da fuori non cacciano quelli delle stanze, né quelli guardati da poco', () => {
    const s = store(250, 250);
    s.put('stanza', data(1), NOW);
    s.put('solo1', data(1), NOW, true);
    s.put('solo2', data(1), NOW + 1, true);
    expect(s.put('solo3', data(1), NOW + 2, true)).toBe(false);
    expect(s.put('solo4', data(1), NOW + SOLO_SAFE, true)).toBe(true);
    expect(['stanza', 'solo1', 'solo2', 'solo4'].map((id) => !!s.get(id, NOW))).toEqual([true, false, true, true]);
  });

  it('un archivio nato prima si apre ancora', () => {
    const db = new DatabaseSync(':memory:');
    db.prepare('CREATE TABLE films (id TEXT PRIMARY KEY, at INTEGER NOT NULL, seen INTEGER NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL)').all();
    db.prepare('INSERT INTO films VALUES (?, ?, ?, ?, ?)').all('vecchio', NOW, NOW, 100, data(7));
    for (let i = 0; i < 2; i++) expect(store(undefined, undefined, db).get('vecchio', NOW)).toEqual(data(7));
  });

  it('un film piccolo che si gonfia in memoria si rifiuta senza leggerlo', () => {
    const bytes = new Uint8Array(5_000_006).fill(0x20);
    bytes.set([0x46, 1]);
    new DataView(bytes.buffer).setUint32(2, 5_000_000, true);
    const parse = vi.spyOn(JSON, 'parse');
    expect(decodeFilm(bytes)).toBeNull();
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
  });

  it('ne accetta un numero limitato all\'ora', () => {
    const s = store();
    for (let i = 0; i < FILM_HOURLY; i++) expect(s.put(`f${i}`, data(1), NOW)).toBe(true);
    expect(s.put('troppo', data(1), NOW)).toBe(false);
    expect(s.put('dopo', data(1), NOW + 3_700_000)).toBe(true);
  });
});
