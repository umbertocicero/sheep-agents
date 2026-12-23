import { describe, expect, it } from 'vitest';
import { LabMatch } from '../src/lab/labMatch';
import { recordMatch, tellTape } from '../src/lab/story';
import { TapePlayer, TapeRecorder, parseTape, tidy } from '../src/sim/tape';
import { emptyCommand, type Command } from '../src/sim/types';

describe('replica di una partita', () => {
  const setup = { seed: 1000, botSeed: 7, difficulty: 'medium', player: 'bot' } as const;

  it('rigioca identica una partita intera, anche passando da un file', () => {
    const tape = recordMatch(setup, 'prova');
    const { lines, divergedAt, finished } = tellTape(parseTape(JSON.stringify(tape))!);
    expect(divergedAt).toBeNull();
    expect(finished).toBe(true);
    expect(tape.checks.length).toBeGreaterThan(5);
    expect(lines.at(-1)).toMatch(/vince|superstite/);
  }, 60_000);

  it('se qualcosa cambia se ne accorge', () => {
    const tape = recordMatch({ ...setup, player: 'fermo' }, null);
    tape.checks[1] ^= 1;
    expect(tellTape(tape).divergedAt).toBeCloseTo(10);
  }, 60_000);

  it('conserva ogni comando, compresi quelli brevi e la mira', () => {
    const { sim } = new LabMatch(setup);
    const rec = new TapeRecorder(sim, { version: null, seed: 1, botSeed: 1, difficulty: 'easy' });
    const cmds: Command[] = Array.from({ length: 50 }, (_, i) => tidy({
      ...emptyCommand(3, Math.floor(i / 10) / 3), jump: i === 7, fire: i === 20, aim: i > 15, moveX: i > 30 ? 0.123456 : 0,
      aimSlope: i > 15 ? -0.01 : 0, aimFrom: i > 15 && i < 40 ? { x: 1 / 3, y: 1, z: -2 } : null,
    }));
    for (const c of cmds) rec.command(c);
    const back = new TapePlayer(parseTape(JSON.stringify(rec.tape))!);
    expect(cmds.map(() => back.command(3))).toEqual(cmds);
  });

  it('rifiuta un file che non è una registrazione', () => {
    const good = { v: 1, version: null, seed: 1, botSeed: 1, difficulty: 'easy', moves: [[0, 1], 3], checks: [5] };
    expect(parseTape(JSON.stringify(good))).toEqual(good);
    for (const bad of ['', 'null', '[]', '{}', ...[
      { ...good, seed: -1 }, { ...good, difficulty: 'boh' }, { ...good, moves: [[99, 1]] }, { ...good, moves: [[0]] }, { ...good, moves: [0] }, { ...good, checks: ['x'] },
    ].map((x) => JSON.stringify(x))]) expect(parseTape(bad)).toBeNull();
  });
});
