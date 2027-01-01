import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { Lesson, LessonMode } from '../src/game/lesson';
import { yawOf } from '../src/sim/math';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand, type Command } from '../src/sim/types';

function pasture(seed: number) {
  const sim = new Simulation({ seed, config: cloneConfig(), mode: new LessonMode(), scheduledEvents: false });
  const lesson = new Lesson(sim);
  const me = sim.player!;
  const log: string[] = [];
  const step = (mine: Partial<Command> = {}): void => {
    const cmd = lesson.gate({ ...emptyCommand(me.id, me.agent!.lookYaw), ...mine });
    lesson.tick(sim.step([cmd, ...lesson.commands()]));
    const { text } = lesson.view();
    if (log.at(-1) !== text) log.push(text);
  };
  return { sim, lesson, me, step, log };
}

/** Chi impara in fretta: fa ciò che dice la prova, vedendo solo ciò che mostra. */
function pupil(f: ReturnType<typeof pasture>): Partial<Command> {
  const { sim, lesson, me } = f;
  const v = lesson.view();
  const walk = (x: number, z: number, run = false): Partial<Command> => {
    const d = Math.hypot(x - me.x, z - me.z) || 1;
    const [vx, vz] = sim.world.avoid(me.x, me.z, (x - me.x) / d, (z - me.z) / d, x, z);
    return { moveX: vx, moveZ: vz, run, lookYaw: yawOf(vx, vz) };
  };
  if (v.ok) return {};
  if (v.ring && v.teach !== 'graze' && !me.grazing) return walk(v.ring.x, v.ring.z);
  if (v.step === 0) return { graze: true };
  if (v.step === 1 || v.step === 7) return v.teach === 'run' ? walk(-me.x * 3, -me.z * 3, true) : {};
  const o = sim.sheep[v.mark ?? sim.agentIds.at(-1)!];
  const d = Math.hypot(o.x - me.x, o.z - me.z);
  const at = yawOf(o.x - me.x, o.z - me.z);
  if (v.step === 2) return walk(o.x, o.z, d > 6);
  if (v.step === 3) {
    if (me.shearing >= 0) return {};
    return d > 1.5 ? walk(o.x, o.z) : { shear: true, lookYaw: at };
  }
  if (v.step === 4) {
    if (me.carrying < 0) return d > 1.5 ? walk(o.x, o.z) : { grab: true, lookYaw: at };
    const ways = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) => ({ yaw: yawOf(x, z), d: sim.world.edge(me.x, me.z, x, z) }));
    return { grab: true, lookYaw: ways.sort((a, b) => a.d - b.d)[0].yaw };
  }
  if (v.step === 5) return { struggle: sim.tick % 4 === 0 };
  return { aim: o.grazing, fire: o.grazing && me.agent!.aimT >= sim.cfg.agent.drawTime - 1e-6, aimYaw: at, lookYaw: at };
}

describe('prova pratica', () => {
  it('chi segue le istruzioni la finisce in circa un minuto, da qualunque gregge', () => {
    const times: number[] = [];
    for (let seed = 1; seed <= 11; seed++) {
      const f = pasture(seed);
      while (!f.lesson.finished && f.sim.time < 180) f.step(pupil(f));
      expect(f.lesson.finished, `seed ${seed}: ${f.log.join(' / ')}`).toBe(true);
      expect(f.me.alive).toBe(true);
      times.push(f.sim.time);
    }
    times.sort((a, b) => a - b);
    expect(times[5]).toBeGreaterThan(40);
    expect(times[5]).toBeLessThan(80);
  });

  it('chi non fa niente non viene eliminato e resta al primo obiettivo', () => {
    const f = pasture(3);
    for (let i = 0; i < 30 * 60; i++) f.step();
    expect(f.lesson.view().step).toBe(0);
    expect(f.me.alive).toBe(true);
  });

  it('chi resta fermo allo sparo riprova', () => {
    const f = pasture(3);
    while (f.lesson.view().step < 1) f.step(pupil(f));
    const from = f.sim.panicHistory.length;
    for (let i = 0; i < 30 * 16; i++) f.step();
    expect(f.lesson.view().step).toBe(1);
    expect(f.sim.panicHistory.length - from).toBeGreaterThanOrEqual(2);
  });

  it('i comandi non ancora insegnati non fanno nulla', () => {
    const f = pasture(3);
    for (let i = 0; i < 60; i++) f.step({ aim: true, fire: true, jump: true, dance: true, run: true, grab: true, shear: true });
    expect(f.me.agent).toMatchObject({ aimT: 0, shotsFired: 0 });
    expect(f.me.carrying).toBe(-1);
    expect(f.me.shearing).toBe(-1);
  });

  it('tosando la sospetta da davanti se ne accorge e si sposta', () => {
    const f = pasture(3);
    while (f.lesson.view().step < 3) f.step(pupil(f));
    for (let i = 0; i < 90; i++) f.step();
    const o = f.sim.sheep[f.lesson.view().mark!];
    const yaw = o.yaw + o.headYaw;
    Object.assign(f.me, { x: o.x + Math.sin(yaw) * 1.3, z: o.z + Math.cos(yaw) * 1.3 });
    const at = { x: o.x, z: o.z };
    f.step({ shear: true, lookYaw: yawOf(o.x - f.me.x, o.z - f.me.z) });
    for (let i = 0; i < 60; i++) f.step({ lookYaw: yawOf(o.x - f.me.x, o.z - f.me.z) });
    expect(Math.hypot(o.x - at.x, o.z - at.z)).toBeGreaterThan(1.5);
    expect(o.shear).toBeLessThan(1);
    expect(f.lesson.view().step).toBe(3);
  });
});
