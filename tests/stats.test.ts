import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { Room, type Conn } from '../server/room';
import { HOURLY, LIVE, StatsStore, allowed, type StoredMatch } from '../server/stats';
import { scale } from '../src/panel/charts';
import { boredom, bots, deaths, durations, grid, happenings, levels, median, moves, overview, pick, seeds, timeline } from '../src/panel/summary';
import { parseMatchStats, type AgentStats, type MatchStats } from '../src/sim/matchStats';

const HOUR = 3_600_000;
const NOW = new Date(2026, 11, 23, 18, 30).getTime();

function store(): StatsStore {
  const db = new DatabaseSync(':memory:');
  return new StatsStore({
    exec: (q, ...args) => {
      const rows = db.prepare(q).all(...args);
      return { toArray: () => rows };
    },
  });
}

const agent = (a: Partial<AgentStats> = {}): AgentStats => ({
  kind: 'human', profile: null, won: false, start: { x: 0, z: 0 }, diedAt: null, died: null, killedBy: null, left: false, kills: 0, innocent: 0,
  shots: 0, firstShotAt: null, draws: 0, jumps: 0, dances: 0, throws: 0, shears: 0, fed: 0, bleats: 0, runTime: 0, grazeTime: 0, ...a,
});
const match = (m: Partial<MatchStats> = {}): MatchStats => ({
  v: 1, source: 'solo', seed: 1, difficulty: 'medium', version: 'abc', device: 'phone', fps: 60, duration: 120, outcome: 'last-standing',
  firstShotAt: null, firstKillAt: null, dogDownAt: null, stormAt: null, finalAt: null,
  panics: { bark: 0, thunder: 0, shot: 0, bolt: 0, rock: 0 }, boltKills: 0, volcano: false, propHits: 0, agents: [agent()], ...m,
});

describe('archivio delle statistiche', () => {
  it('conta chi è collegato e dimentica chi tace', () => {
    const s = store();
    s.ping({ id: 'aaaaa', place: 'menu' }, NOW);
    s.ping({ id: 'aaaaa', place: 'solo' }, NOW);
    s.ping({ id: 'bbbbb', place: 'solo' }, NOW + 1000);
    s.seen('r-ABCDE', 'playing', 3, NOW + 1000);
    expect(s.live(NOW + 1000)).toEqual({ menu: 0, solo: 2, lobby: 0, playing: 3, rooms: 1 });
    s.ping({ id: 'bbbbb', place: null }, NOW + 2000);
    s.seen('r-ABCDE', 'lobby', 0, NOW + 2000);
    expect(s.live(NOW + 2000)).toEqual({ menu: 0, solo: 1, lobby: 0, playing: 0, rooms: 0 });
    expect(s.live(NOW + LIVE.silent + 1).solo).toBe(0);
    // Il massimo dell'ora resta.
    expect(s.panel(0, NOW + 2000).peaks).toEqual([[Math.floor(NOW / HOUR) * HOUR, 5]]);
  });

  it('telefoni inventati a migliaia non nascondono le stanze', () => {
    const s = store();
    for (let i = 0; i <= LIVE.max; i++) s.ping({ id: `finto-${i}`, place: 'menu' }, NOW);
    s.seen('r-ABCDE', 'playing', 3, NOW);
    expect(s.live(NOW)).toMatchObject({ menu: LIVE.max, playing: 3, rooms: 1 });
  });

  it('una partita raccontata due volte conta una volta: vale l’ultima', () => {
    const s = store();
    expect(s.solo({ id: 'partita-1', stats: match({ outcome: 'quit' }) }, NOW)).toBe(true);
    expect(s.solo({ id: 'partita-1', stats: match() }, NOW + 5000)).toBe(true);
    const { matches } = s.panel(0, NOW);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toEqual({ at: NOW, stats: match() });
  });

  it('rifiuta messaggi falsi e troppe partite', () => {
    const s = store();
    expect(s.ping({ id: "x'; DROP", place: 'menu' }, NOW)).toBe(false);
    expect(s.ping({ id: 'aaaaa', place: 'playing' }, NOW)).toBe(false);
    expect(s.ping(null, NOW)).toBe(false);
    expect(s.solo({ id: 'partita-1', stats: match({ source: 'online' }) }, NOW)).toBe(false);
    expect(s.solo({ id: 'partita-1', stats: {} }, NOW)).toBe(false);
    for (let i = 0; i < HOURLY; i++) s.solo({ id: `partita-${i}`, stats: match() }, NOW);
    expect(s.solo({ id: 'di-troppo', stats: match() }, NOW)).toBe(false);
    expect(s.solo({ id: 'dopo-un-ora', stats: match() }, NOW + HOUR + 1)).toBe(true);
  });

  it('il pannello si apre solo con la chiave', async () => {
    expect(await allowed('Bearer giusta', 'giusta')).toBe(true);
    expect(await allowed('Bearer sbagliata', 'giusta')).toBe(false);
    expect(await allowed(null, 'giusta')).toBe(false);
    // Senza chiave impostata resta chiuso, qualunque cosa si scriva.
    expect(await allowed('Bearer undefined', undefined)).toBe(false);
    expect(await allowed('Bearer ', '')).toBe(false);
  });

  it('una partita online finita lascia le sue statistiche sul server, senza nomi', () => {
    const ended: MatchStats[] = [];
    let now = NOW;
    let seed = 9;
    const sent: string[] = [];
    const room = new Room('ABCDE', { random32: () => seed++, token: () => `t${seed++}`, ended: (s) => s && ended.push(s) }, now);
    const phones = ['Anna', 'Bruno'].map((name) => {
      const c: Conn = { send: (d) => typeof d === 'string' && sent.push(d), close: () => undefined };
      room.receive(c, JSON.stringify({ t: 'hello', name, stats: true }), now);
      return c;
    });
    expect(room.people).toBe(2);
    room.receive(phones[0], JSON.stringify({ t: 'start' }), now);
    for (let i = 0; i < 300; i++) room.update((now += 33));
    expect(room.phase).toBe('playing');
    room.receive(phones[1], JSON.stringify({ t: 'leave' }), now);
    room.update((now += 40));
    expect(ended).toHaveLength(1);
    expect(ended[0].agents.map((a) => [a.won, a.left])).toEqual([[true, false], [false, true]]);
    expect(parseMatchStats(ended[0])).toEqual(ended[0]);
    expect(JSON.stringify(ended)).not.toMatch(/Anna|Bruno|ABCDE/);
    expect(sent.join()).not.toContain('"seed"');
  });

  it('una partita online non lascia statistiche se anche una sola persona non ha detto sì', () => {
    const ended: MatchStats[] = [];
    let now = NOW;
    let seed = 9;
    const room = new Room('ABCDE', { random32: () => seed++, token: () => `t${seed++}`, ended: (s) => s && ended.push(s) }, now);
    const phones = [true, false].map((stats, i) => {
      const c: Conn = { send: () => undefined, close: () => undefined };
      room.receive(c, JSON.stringify({ t: 'hello', name: `P${i}`, stats }), now);
      return c;
    });
    room.receive(phones[0], JSON.stringify({ t: 'start' }), now);
    for (let i = 0; i < 300; i++) room.update((now += 33));
    room.receive(phones[1], JSON.stringify({ t: 'leave' }), now);
    room.update((now += 40));
    expect(room.phase).not.toBe('playing');
    expect(ended).toHaveLength(0);
  });
});

describe('conti del pannello', () => {
  it('chi esce dopo essere stato eliminato non ha abbandonato, e ha perso', () => {
    const o = overview([
      match({ agents: [agent({ won: true }), agent({ kind: 'bot', diedAt: 9, innocent: 2 })] }),
      match({ outcome: 'quit', agents: [agent({ diedAt: 30 })] }),
      match({ outcome: 'quit', duration: 20 }),
    ]);
    expect(o.abandoned).toEqual({ yes: 1, of: 3 });
    expect(o.wins).toEqual({ yes: 1, of: 2 });
    expect(o.innocent).toBe(2);
    expect(o.innocentByBots).toBe(2);
    expect(o.duration).toBe(120);
    expect(overview([]).wins).toEqual({ yes: 0, of: 0 });
  });

  it('le mosse contano solo le persone', () => {
    const jump = moves([
      match({ agents: [agent({ won: true, jumps: 4 }), agent({ kind: 'bot', jumps: 50 })] }),
      match({ agents: [agent({ diedAt: 60 })] }),
    ]).find((m) => m.name === 'Saltare')!;
    expect(jump.used).toEqual({ yes: 1, of: 2 });
    expect(jump.perMinute).toBeCloseTo(4 / 3);
    expect(jump.winsWith).toEqual({ yes: 1, of: 1 });
    expect(jump.winsWithout).toEqual({ yes: 0, of: 1 });
  });

  it('bot per carattere, seed ripetuti e durate', () => {
    const bot = (won: boolean): AgentStats => agent({ kind: 'bot', profile: 'mimic', won, shots: 2, kills: 1 });
    expect(bots([match({ agents: [bot(true)] }), match({ agents: [bot(false)] }), match({ outcome: 'quit', agents: [bot(false)] })])[0])
      .toMatchObject({ profile: 'mimic', seen: 2, wins: { yes: 1, of: 2 }, accuracy: { yes: 2, of: 4 } });
    const lost = agent({ diedAt: 10 });
    const list = [...[1, 1, 1].map((seed) => match({ seed, agents: [lost] })), ...[2, 2, 2, 2, 2].map((seed) => match({ seed, agents: [agent({ won: true })] })), match({ seed: 3 })];
    expect(seeds(list).map((s) => s.seed)).toEqual([1, 2]);
    const d = durations([match({ duration: 59 }), match({ duration: 3000 }), match({ duration: 61, outcome: 'quit' })]);
    expect([d[0].finished, d[1].quit, d[7].finished]).toEqual([1, 1, 1]);
    expect(median([3, 1, 2, 4])).toBe(2.5);
  });

  it('la linea del tempo ha una casella per ogni giorno o ora', () => {
    const at = (h: number, source: 'solo' | 'online'): StoredMatch => ({ at: NOW - h * HOUR, stats: match({ source }) });
    const list = [at(0, 'solo'), at(1, 'online'), at(30, 'solo')];
    const week = timeline(list, [[NOW - HOUR, 4], [NOW, 2]], 7, NOW);
    expect(week).toHaveLength(7);
    expect(week[6]).toMatchObject({ solo: 1, online: 1, peak: 4 });
    expect(week[5].solo).toBe(1);
    const day = timeline(list, [], 1, NOW);
    expect(day).toHaveLength(24);
    expect(day.reduce((n, s) => n + s.solo + s.online, 0)).toBe(2);
    expect(pick(list, { source: 'online', difficulty: 'all' })).toHaveLength(1);
  });

  it('livelli, eventi, eliminazioni e noia', () => {
    const dead = match({ difficulty: 'easy', duration: 100, outcome: 'quit', quiet: 30, panics: { bark: 3, thunder: 0, shot: 1, bolt: 0, rock: 0 }, agents: [agent({ diedAt: 40, died: { x: 27, z: -19 }, killedBy: 1 }), agent({ kind: 'bot' })] });
    const list = [dead, match({ difficulty: 'hard', duration: 60, outcome: 'quit' })];
    expect(levels(list).map((r) => [r.level, r.matches])).toEqual([['easy', 1], ['hard', 1]]);
    expect(happenings(list).find((h) => h.name === 'Abbaio del cane')).toMatchObject({ seen: { yes: 1, of: 2 }, each: 1.5 });
    expect(deaths(list)).toEqual([{ x: 27, z: -19, at: 40, by: 'bot' }]);
    expect(grid(deaths(list), 28, 20, 4, 2)).toEqual([0, 0, 0, 1, 0, 0, 0, 0]);
    expect(boredom(list)).toMatchObject({ quiet: 30, alive: [60], dead: [100] });
  });

  it('la scala ha numeri tondi', () => {
    expect(scale(0)).toEqual({ top: 1, step: 1 });
    expect(scale(3)).toEqual({ top: 3, step: 1 });
    expect(scale(37)).toEqual({ top: 40, step: 10 });
  });
});
