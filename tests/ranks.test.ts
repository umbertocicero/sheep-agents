import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { RankStore, weekOf, type RankResult } from '../server/ranks';
import { Room, type Conn } from '../server/room';
import { RANK } from '../src/net/protocol';

const DAY = 86_400_000;
/** Venerdì. */
const NOW = Date.UTC(2027, 0, 1, 12);
const key = (n: number): string => n.toString(16).padStart(24, '0');
const ANNA = key(1);
const BRUNO = key(2);

function store(db = new DatabaseSync(':memory:'), now = NOW): RankStore {
  return new RankStore({
    exec: (q, ...args) => {
      const rows = db.prepare(q).all(...args);
      return { toArray: () => rows };
    },
  }, now);
}
const result = (k: string, name: string, won = false, kills = 0): RankResult => ({ key: k, name, won, kills });

describe('classifiche dei giocatori', () => {
  it('la settimana comincia lunedì', () => {
    expect(weekOf(NOW)).toBe(Date.UTC(2026, 11, 28));
    expect(weekOf(Date.UTC(2027, 0, 3, 23, 59))).toBe(Date.UTC(2026, 11, 28));
    expect(weekOf(Date.UTC(2027, 0, 4))).toBe(Date.UTC(2027, 0, 4));
  });

  it('un nome volgare non compare, nemmeno se era già in archivio', async () => {
    const s = store();
    await s.add([result(ANNA, 'Stronzo', true, 1), result(BRUNO, 'Bruno', true, 1)], NOW);
    const { week } = await s.read(ANNA, NOW);
    expect(week.wins.top.map((r) => r.name)).toEqual(['Bruno']);
    expect(week.wins.me).toBeNull();
    await s.add([result(ANNA, 'Anna', true, 1)], NOW);
    expect((await s.read(ANNA, NOW)).week.wins.me).toMatchObject({ name: 'Anna', wins: 2 });
  });

  it('somma le partite e ordina per vittorie ed eliminazioni, con l’ultimo nome usato', async () => {
    const s = store();
    await s.add([result(ANNA, 'Anna', true, 1), result(BRUNO, 'Bruno', false, 3)], NOW);
    await s.add([result(ANNA, 'Annina', true, 0), result(BRUNO, 'Bruno', false, 1)], NOW);
    const { week, always } = await s.read(BRUNO, NOW);
    expect(week.wins.top).toEqual([{ place: 1, name: 'Annina', played: 2, wins: 2, kills: 1, you: false }]);
    expect(week.wins.me).toBeNull();
    expect(week.kills.top.map((r) => [r.place, r.name, r.kills, r.you])).toEqual([[1, 'Bruno', 4, true], [2, 'Annina', 1, false]]);
    expect(always).toEqual(week);
  });

  it('la settimana nuova riparte da zero, il totale resta', async () => {
    const s = store();
    await s.add([result(ANNA, 'Anna', true)], NOW);
    expect((await s.read(null, NOW + 7 * DAY)).week.wins.top).toEqual([]);
    await s.add([result(BRUNO, 'Bruno', true)], NOW + 7 * DAY);
    const r = await s.read(null, NOW + 7 * DAY);
    expect(r.week.wins.top.map((x) => x.name)).toEqual(['Bruno']);
    expect(r.always.wins.top.map((x) => [x.place, x.name])).toEqual([[1, 'Anna'], [1, 'Bruno']]);
  });

  it('la percentuale conta solo da qualche partita in su', async () => {
    const s = store();
    for (let i = 1; i <= RANK.minPlayed; i++) {
      expect((await s.read(null, NOW)).always.rate.top).toEqual([]);
      await s.add([result(ANNA, 'Anna', i === 1)], NOW);
    }
    expect((await s.read(null, NOW)).always.rate.top).toHaveLength(1);
  });

  it('chi è oltre le righe mostrate vede il suo posto, e nessuno riceve chiavi', async () => {
    const s = store();
    await s.add(Array.from({ length: RANK.top + 5 }, (_, i) => result(key(i + 1), `P${i}`, true, 100 - i)), NOW);
    const r = await s.read(key(RANK.top + 3), NOW);
    expect(r.week.wins.top).toHaveLength(RANK.top);
    expect(r.week.wins.me).toMatchObject({ place: RANK.top + 3, you: true });
    expect(JSON.stringify(r)).not.toMatch(/[0-9a-f]{24}/);
  });

  it('chi esce viene cancellato e non rientra da una partita ancora in corso', async () => {
    const db = new DatabaseSync(':memory:');
    const s = store(db);
    await s.add([result(ANNA, 'Anna', true)], NOW);
    await s.leave(ANNA, NOW);
    await s.add([result(ANNA, 'Anna', true)], NOW);
    expect((await s.read(ANNA, NOW)).always.wins).toEqual({ top: [], me: null });
    expect(JSON.stringify([db.prepare('SELECT * FROM ranked').all(), db.prepare('SELECT * FROM ranks').all()])).not.toMatch(/Anna/);
    expect(s.players()).toEqual([]);
  });

  it('chi è uscito non lascia niente dopo due giorni, nemmeno con chiavi inventate', async () => {
    const db = new DatabaseSync(':memory:');
    const s = store(db);
    for (let i = 10; i < 30; i++) await s.leave(key(i), NOW);
    await s.leave(ANNA, NOW + 3 * DAY);
    expect(db.prepare('SELECT COUNT(*) AS n FROM ranked').all()).toEqual([{ n: 1 }]);
  });

  it('dal pannello un nome si nasconde e si rimette, anche se intanto gioca', async () => {
    const s = store();
    await s.add([result(ANNA, 'Brutta parola', true)], NOW);
    const [{ n }] = s.players();
    s.hide(n, true);
    await s.add([result(ANNA, 'Altra parola', true)], NOW);
    expect((await s.read(null, NOW)).always.wins.top).toEqual([]);
    expect(s.players()).toMatchObject([{ name: 'Altra parola', hidden: true }]);
    s.hide(n, false);
    expect((await s.read(null, NOW)).always.wins.top).toHaveLength(1);
  });

  it('dimentica chi non gioca da un anno', async () => {
    const db = new DatabaseSync(':memory:');
    await store(db).add([result(ANNA, 'Anna', true)], NOW);
    expect((await store(db, NOW + 364 * DAY).read(null, NOW)).always.wins.top).toHaveLength(1);
    expect((await store(db, NOW + 366 * DAY).read(null, NOW)).always.wins.top).toEqual([]);
  });

  it('a ogni partita finita rilegge solo chi ha giocato, e l\'elenco resta quello dell\'archivio', async () => {
    const db = new DatabaseSync(':memory:');
    let rows = 0;
    const s = new RankStore({
      exec: (q, ...args) => {
        const list = db.prepare(q).all(...args);
        if (q.startsWith('SELECT')) rows += list.length;
        return { toArray: () => list };
      },
    }, NOW);
    await s.add(Array.from({ length: 300 }, (_, i) => result(key(i + 10), `G${i}`, i % 3 === 0, i % 5)), NOW);
    await s.read(null, NOW);
    rows = 0;
    for (let i = 0; i < 20; i++) {
      // Uno nuovo, uno che c'era già e ogni tanto uno che cambia nome, esce o viene nascosto.
      await s.add([result(key(1000 + i), `N${i}`, true, 2), result(key(10 + i), i % 7 ? `G${i}` : 'Stronzo', false, 1)], NOW);
      if (i === 5) await s.leave(key(40), NOW);
      expect(await s.read(key(10 + i), NOW)).toEqual(await store(db).read(key(10 + i), NOW));
    }
    expect(rows).toBeLessThan(200);
    s.hide(50, true);
    expect(await s.read(null, NOW)).toEqual(await store(db).read(null, NOW));
    const monday = NOW + 7 * DAY;
    await s.add([result(ANNA, 'Anna', true)], monday);
    expect(await s.read(ANNA, monday)).toEqual(await store(db, monday).read(ANNA, monday));
  });
});

/** Gioca una partita in cui il secondo esce subito, e dice che cosa va in classifica. */
function play(keys: (string | undefined)[], opts: { fill?: boolean; later?: string | null } = {}): { ranks: RankResult[]; sent: string } {
  let seed = 5;
  let now = 1_000_000;
  let ranks: RankResult[] | null = null;
  const sent: string[] = [];
  const room = new Room('ABCDE', { random32: () => seed++, token: () => `t${seed++}`, ended: (_, r) => (ranks = r) }, now);
  const conns = keys.map((rank, i): Conn => {
    const c: Conn = { send: (d) => typeof d === 'string' && sent.push(d), close: () => undefined };
    room.receive(c, JSON.stringify({ t: 'hello', name: `P${i}`, rank }), now);
    return c;
  });
  if (opts.fill) room.receive(conns[0], '{"t":"fill","on":true}', now);
  room.receive(conns[0], '{"t":"start"}', now);
  for (let i = 0; i < 180; i++) room.update((now += 34));
  if (opts.later !== undefined) room.receive(conns[0], JSON.stringify({ t: 'rank', rank: opts.later }), now);
  for (const c of opts.fill ? conns : conns.slice(1)) room.receive(c, '{"t":"leave"}', now);
  for (let i = 0; i < 2000 && !ranks; i++) room.update((now += 34));
  return { ranks: ranks!, sent: sent.join() };
}

describe('risultati di una stanza per le classifiche', () => {
  it('conta solo chi ha scelto di esserci, e la chiave non arriva agli altri', () => {
    const { ranks, sent } = play([ANNA, undefined]);
    expect(ranks).toEqual([result(ANNA, 'P0', true)]);
    expect(sent).not.toContain(ANNA);
  });

  it('chi esce prima della fine ha giocato e non ha vinto', () => {
    expect(play([ANNA, BRUNO]).ranks).toEqual([result(ANNA, 'P0', true), result(BRUNO, 'P1')]);
  });

  it('a partita cominciata non si sceglie più: entrare vincendo o uscire perdendo gonfierebbe la percentuale', () => {
    expect(play([undefined, undefined], { later: ANNA }).ranks).toEqual([]);
    expect(play([ANNA, undefined], { later: null }).ranks).toEqual([result(ANNA, 'P0', true)]);
  });

  it('chiavi false e due schede dello stesso telefono non contano', () => {
    expect(play(["x'; DROP", undefined]).ranks).toEqual([]);
    expect(play([ANNA, ANNA]).ranks).toEqual([]);
  });

  it('contro i soli bot non conta', () => {
    expect(play([ANNA], { fill: true }).ranks).toEqual([]);
  });
});
