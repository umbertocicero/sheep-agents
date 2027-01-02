import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { BotBrain } from '../src/bots/botBrain';
import { FLYING, HELD, aloftHeight, grabTarget, heldAt, landingSpot, lerpToss } from '../src/sim/carry';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation, type Sheep } from '../src/sim/simulation';
import { emptyCommand, type Command, type SimEvent } from '../src/sim/types';
import { newJump } from '../src/sim/jump';
import { predictStep, type Body } from '../src/net/predict';
import { decodeSnapshot, encodeSnapshot } from '../src/net/protocol';

/** Chi gioca in un prato libero, girato verso +x, con una pecora vera e un bot a portata di zampa quando serve. */
function field(seed = 4) {
  const cfg = cloneConfig();
  const sim = new Simulation({ seed, config: cfg, mode: new ClassicMode(240, 1), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const me = sim.player!;
  const bot = sim.sheep.find((s) => s.role === 'bot')!;
  const wool = sim.sheep.find((s) => s.role === 'normal')!;
  for (const s of sim.sheep) if (![me, bot, wool].includes(s)) s.alive = false;
  const at = (s: Sheep, x: number, z: number, yaw = Math.PI / 2): void => {
    Object.assign(s, { x, z, px: x, pz: z, yaw, pyaw: yaw, vx: 0, vz: 0, headYaw: 0 });
  };
  const c0 = { x: -20, z: 0 };
  at(me, c0.x, c0.z);
  at(bot, c0.x, c0.z + 12);
  at(wool, c0.x, c0.z - 12);
  const events: SimEvent[] = [];
  const step = (mine: Partial<Command> = {}, his: Partial<Command> = {}): void => {
    events.push(...sim.step([{ ...emptyCommand(me.id, Math.PI / 2), ...mine }, { ...emptyCommand(bot.id, Math.PI / 2), ...his }]));
  };
  const run = (secs: number, mine?: Partial<Command>, his?: Partial<Command>): void => {
    for (let i = 0; i < secs * 30; i++) step(mine, his);
  };
  const near = (s: Sheep): void => at(s, me.x + 1.3, me.z);
  return { cfg, sim, me, bot, wool, at, step, run, near, events };
}

describe('prendi e lancia', () => {
  it('prende chi è a un passo e davanti, non chi è lontano o dietro', () => {
    const f = field();
    f.step({ grab: true });
    expect(f.me.carrying).toBe(-1);
    f.at(f.wool, f.me.x - 1.3, f.me.z);
    f.step({ grab: true });
    expect(f.me.carrying).toBe(-1);
    f.near(f.wool);
    f.step({ grab: true });
    expect(f.me.carrying).toBe(f.wool.id);
    expect(f.events.some((e) => e.type === 'grab')).toBe(true);
  });

  it('la tiene quanto vuole, e la porta con sé camminando piano', () => {
    const f = field();
    f.near(f.wool);
    f.step({ grab: true });
    // Un doppio tocco non la butta via.
    f.step({ grab: true });
    f.run(120);
    expect(f.wool.toss).toBe(HELD);
    const x = f.me.x;
    f.run(3, { moveX: 1, run: true });
    const speed = (f.me.x - x) / 3;
    expect(speed).toBeGreaterThan(0.4);
    expect(speed).toBeLessThan(f.cfg.flock.walkSpeed);
    const h = heldAt(f.me, f.cfg);
    expect(Math.hypot(f.wool.x - h.x, f.wool.z - h.z)).toBeLessThan(0.05);
  });

  it('chi è in braccio o in volo non spara, non si muove e non rivela niente', () => {
    const f = field();
    f.near(f.bot);
    f.step({ grab: true });
    const wild = { aim: true, fire: true, moveZ: 1, run: true, jump: true, dance: true, grab: true, aimYaw: -Math.PI / 2, lookYaw: -Math.PI / 2 };
    f.run(5, {}, wild);
    expect(f.bot.toss).toBe(HELD);
    f.step({ grab: true, lookPitch: 0.4 }, wild);
    while (f.bot.toss > 0) f.step({}, { ...wild, aim: true });
    expect(f.events.filter((e) => ['shot', 'draw', 'jump'].includes(e.type))).toEqual([]);
    expect(f.sim.isRevealed(f.bot)).toBe(false);
    expect(f.me.alive).toBe(true);
    // Rimesso a terra torna padrone di sé.
    f.run(2, {}, { aim: true, fire: true, aimYaw: -Math.PI / 2, lookYaw: -Math.PI / 2 });
    expect(f.events.some((e) => e.type === 'shot' && e.id === f.bot.id)).toBe(true);
  });

  it('chi porta una pecora non spara, e dopo il lancio aspetta che si rialzi', () => {
    const f = field();
    f.near(f.wool);
    f.step({ grab: true });
    f.run(3, { aim: true, fire: true });
    expect(f.events.some((e) => e.type === 'shot' || e.type === 'draw')).toBe(false);
    f.step({ grab: true });
    while (f.wool.toss > 0) {
      f.step({ aim: true });
      if (f.wool.toss > 0) expect(f.me.agent!.aimT).toBe(0);
    }
    f.run(1, { aim: true });
    expect(f.me.agent!.aimT).toBeGreaterThan(0);
  });

  it('cade dove dice il cerchio, più lontano guardando in alto, e non si fa male', () => {
    const dist = [-0.5, 0.4].map((lookPitch) => {
      const f = field();
      f.near(f.wool);
      f.step({ grab: true });
      f.run(1);
      const to = landingSpot(f.wool, Math.PI / 2, lookPitch, f.sim.world, f.cfg);
      f.step({ grab: true, lookPitch });
      let top = 0;
      let thud: SimEvent | undefined;
      while (!thud) {
        f.step();
        top = Math.max(top, aloftHeight(f.wool.toss, f.cfg));
        thud = f.events.find((e) => e.type === 'thud');
      }
      if (thud.type === 'thud') expect(Math.hypot(thud.x - to.x, thud.z - to.z)).toBeLessThan(0.05);
      expect(top).toBeGreaterThan(f.cfg.carry.height);
      f.run(2);
      expect(f.wool.alive).toBe(true);
      expect(f.wool.toss).toBe(0);
      return to.x - f.me.x;
    });
    expect(dist[1]).toBeGreaterThan(dist[0] + 5);
  });

  it('un’altra presa subito dopo il lancio non riesce, poi sì', () => {
    const f = field();
    f.near(f.wool);
    f.step({ grab: true });
    f.run(1);
    f.step({ grab: true });
    f.near(f.bot);
    f.step({ grab: true });
    expect(f.me.carrying).toBe(-1);
    f.run(f.cfg.carry.cooldown + 0.1);
    f.near(f.bot);
    f.step({ grab: true });
    expect(f.me.carrying).toBe(f.bot.id);
  });

  it('se chi porta muore o lascia la partita, la pecora cade e si rialza', () => {
    for (const how of ['eliminate', 'releaseAgent', 'autopilot'] as const) {
      const f = field();
      f.near(f.wool);
      f.step({ grab: true });
      f.run(1);
      if (how === 'eliminate') (f.sim as unknown as { eliminate(o: Sheep, by: number): void }).eliminate(f.me, f.bot.id);
      else if (how === 'releaseAgent') f.sim.releaseAgent(f.me.id);
      else f.sim.autopilot(f.me.id, true);
      f.run(3);
      expect(f.wool.toss, how).toBe(0);
      expect(f.wool.alive).toBe(true);
      expect(f.me.carrying).toBe(-1);
    }
  });

  it('chi muore in braccio cade a terra', () => {
    const f = field();
    f.near(f.wool);
    f.step({ grab: true });
    f.run(1);
    (f.sim as unknown as { eliminate(o: Sheep, by: number): void }).eliminate(f.wool, f.bot.id);
    expect(f.me.carrying).toBe(-1);
    f.run(3);
    expect(f.wool.toss).toBe(0);
  });

  it('un agente e una pecora vera presi e lanciati fanno le stesse cose', () => {
    const film = (who: 'bot' | 'wool') => {
      const f = field();
      const o = f[who];
      f.near(o);
      f.step({ grab: true });
      const out: number[][] = [];
      let up = 0;
      while (o.toss > 0) {
        if (o.toss === HELD) up++;
        f.step(up === 90 ? { grab: true, lookPitch: 0.2 } : {}, { moveZ: 1, run: true, aim: true });
        const p = f.sim.toPublic(o);
        if (p.toss > 0) out.push([p.x, p.z, p.vx, p.vz, p.yaw, p.toss, p.headPitch, p.aimProgress, +p.grazing, p.jump, p.dance, +p.revealed]);
      }
      return out;
    };
    // Chi viene dopo nell'elenco parte un tick prima, agente o no: si confronta dalla fine.
    const [a, b] = [film('bot'), film('wool')].map((o) => o.slice(-120));
    expect(a.length).toBe(b.length);
    a.forEach((row, i) => row.forEach((v, k) => expect(v).toBeCloseTo(b[i][k], 5)));
  });

  it('ogni lancio cade in un posto libero, dentro il recinto o ben oltre', () => {
    const { sim, cfg } = field();
    const rng = new Rng(9);
    for (let i = 0; i < 4000; i++) {
      const from = sim.world.clampInside(rng.range(-60, 60), rng.range(-60, 60), 0.6);
      for (let k = 0; k < 6 && sim.world.resolveCircle(from, cfg.flock.radius); k++);
      const to = landingSpot(from, rng.range(-3.14, 3.14), rng.range(-0.5, 0.4), sim.world, cfg);
      if (to.out) {
        expect(sim.world.beyond(to.x, to.z)).toBeGreaterThanOrEqual(1);
        expect(sim.world.beyond(to.x, to.z)).toBeLessThanOrEqual(cfg.wolves.outMax);
        continue;
      }
      expect(Math.abs(to.x)).toBeLessThanOrEqual(sim.world.halfW);
      expect(Math.abs(to.z)).toBeLessThanOrEqual(sim.world.halfD);
      const p = { ...to };
      sim.world.resolveCircle(p, cfg.flock.radius);
      expect(Math.hypot(p.x - to.x, p.z - to.z)).toBeLessThan(0.3);
    }
  });

  it('la scelta di chi prendere non dipende dal ruolo', () => {
    const f = field();
    const view = f.sim.sheep.map((s) => f.sim.toPublic(s));
    f.near(f.bot);
    expect(grabTarget(f.me, Math.PI / 2, f.sim.sheep, f.cfg)).toBe(f.bot.id);
    expect(view.every((v) => !('agent' in v) && !('role' in v))).toBe(true);
  });

  it('la previsione online coincide con il server anche con una pecora in braccio', () => {
    const f = field();
    f.near(f.wool);
    f.step({ grab: true });
    const b: Body = { x: f.me.x, z: f.me.z, vx: f.me.vx, vz: f.me.vz, yaw: f.me.yaw, ...newJump() };
    for (let i = 0; i < 300; i++) {
      const c = { moveX: Math.sin(i / 25), moveZ: Math.cos(i / 40), run: i % 90 < 40, jump: i % 25 === 0, lookYaw: i / 50 };
      if (i > 220) c.moveX = c.moveZ = 0;
      f.step(c);
      predictStep(b, { ...c, aiming: false, carrying: true }, [], f.sim.world, f.cfg, f.sim.dt);
      expect(Math.hypot(b.x - f.me.x, b.z - f.me.z)).toBeLessThan(0.01);
      expect(Math.abs(b.yaw - f.me.yaw)).toBeLessThan(0.01);
    }
  });

  it('l’istantanea porta fase e pecora in braccio', () => {
    const f = field();
    f.near(f.wool);
    const snap = () => decodeSnapshot(encodeSnapshot(1, 2, f.sim.sheep.map((s) => f.sim.toPublic(s)), f.sim.dog, () => false, null))!;
    expect(snap().sheep[f.me.id].carrying).toBe(-1);
    f.step({ grab: true });
    expect(snap().sheep[f.me.id].carrying).toBe(f.wool.id);
    expect(snap().sheep[f.wool.id].toss).toBeGreaterThan(0);
    f.run(1);
    expect(snap().sheep[f.wool.id].toss).toBe(HELD);
  });

  it('tra due istantanee la fase non torna mai indietro', () => {
    expect(lerpToss(2.8, 0, 0.5)).toBeGreaterThan(2.8);
    expect(lerpToss(1.9, 0, 0.5)).toBeLessThanOrEqual(FLYING);
    expect(lerpToss(2.8, 0, 1)).toBe(0);
  });

  it('il bot preso sa chi è stato e appena a terra può vendicarsi', () => {
    const f = field();
    const brain = new BotBrain(f.bot.id, f.cfg.bots.difficulty.hard, new Rng(1), f.cfg, f.sim.world);
    f.near(f.bot);
    f.step({ grab: true });
    for (let i = 0; i < 60; i++) f.step({}, brain.think(f.sim.botView(f.bot.id), f.sim.dt));
    expect(brain.sus.get(f.me.id)!.value).toBeGreaterThan(100);
    f.step({ grab: true, lookPitch: 0 });
    let dead = false;
    for (let i = 0; i < 30 * 30 && !dead; i++) {
      f.step({ graze: true }, brain.think(f.sim.botView(f.bot.id), f.sim.dt));
      dead = !f.me.alive;
    }
    expect(dead).toBe(true);
  });

  it('un bot che prende una pecora la lancia da solo dopo poco', () => {
    const f = field();
    const brain = new BotBrain(f.bot.id, f.cfg.bots.difficulty.medium, new Rng(1), f.cfg, f.sim.world);
    f.near(f.wool);
    f.at(f.bot, f.me.x, f.me.z);
    f.at(f.me, f.me.x, f.me.z + 14);
    f.step({}, { grab: true });
    expect(f.bot.carrying).toBe(f.wool.id);
    for (let i = 0; i < 30 * 4 && f.bot.carrying >= 0; i++) f.step({}, brain.think(f.sim.botView(f.bot.id), f.sim.dt));
    expect(f.bot.carrying).toBe(-1);
    expect(f.events.some((e) => e.type === 'throw' && !e.dropped)).toBe(true);
  });
});

describe('i lupi oltre il recinto', () => {
  /** Chi gioca a `gap` metri dal recinto, girato verso di lui, con qualcuno in braccio. */
  function edge(who: 'bot' | 'wool', gap = 2) {
    const f = field();
    const x = f.sim.world.halfW - gap;
    f.at(f.me, x, 0);
    f.at(f[who], x + 1.2, 0);
    f.step({ grab: true });
    return { ...f, prey: f[who] };
  }
  const up: Partial<Command> = { lookPitch: 0 };

  it('un agente lanciato di là muore, e l’eliminazione è di chi l’ha lanciato', () => {
    const f = edge('bot');
    expect(f.me.carrying).toBe(f.bot.id);
    f.run(2.6, up);
    f.step({ ...up, grab: true });
    f.run(1.5, {}, { moveX: -1, run: true, aim: true, fire: true });
    expect(f.sim.world.beyond(f.bot.x, f.bot.z)).toBeGreaterThan(1);
    // Di là non può fare più niente, e per un attimo è ancora viva.
    expect(f.bot.alive).toBe(true);
    expect(f.bot.agent!.aimT).toBe(0);
    f.run(2);
    expect(f.bot.alive).toBe(false);
    expect(f.me.agent!.victims).toEqual([f.bot.id]);
    expect(f.events.find((e) => e.type === 'eliminated')).toMatchObject({ id: f.bot.id, by: f.me.id, wolves: true });
  });

  it('prendono anche le pecore vere, senza smascherare chi l’ha lanciata', () => {
    const f = edge('wool');
    f.run(2.6, up);
    f.step({ ...up, grab: true });
    f.run(4);
    expect(f.wool.alive).toBe(false);
    expect(f.me.agent).toMatchObject({ fed: 1, kills: 0, innocentHits: 0 });
    expect(f.me.agent!.revealedUntil).toBeLessThan(f.sim.time);
  });

  it('di là si arriva da lontano e di sbieco, non dal centro del pascolo', () => {
    for (const [gap, turn, out] of [[4, 0.7, true], [9, 0, true], [9, -0.5, true], [16, 0, false]] as const) {
      const f = edge('wool', gap);
      const look = { ...up, lookYaw: Math.PI / 2 + turn };
      f.run(3, look);
      f.step({ ...look, grab: true });
      f.run(5);
      expect(f.wool.alive, `${gap} m, ${turn}`).toBe(!out);
    }
  });

  it('un tocco solo basta sempre, anche mentre la sta alzando, e di là parte subito', () => {
    for (const gap of [2, 9, 16]) {
      for (const wait of [0.27, 0.3, 0.4, 0.8, 1.5]) {
        const f = edge('wool', gap);
        f.run(wait, up);
        expect(f.me.carrying).toBe(f.wool.id);
        f.step({ ...up, grab: true });
        f.run(0.15, up);
        expect(f.me.carrying, `a ${gap} m, dopo ${wait} s`).toBe(-1);
        f.run(5);
        expect(f.wool.alive).toBe(gap > 12);
      }
    }
  });

  it('chi è in braccio si libera a forza di tocchi, non tenendo premuto', () => {
    const f = edge('bot');
    const { escapeTaps } = f.cfg.carry;
    f.run(8, {}, { struggle: false });
    expect(f.me.carrying).toBe(f.bot.id);
    let taps = 0;
    for (; f.me.carrying >= 0 && taps < 60; taps++) {
      f.step({}, { struggle: true });
      f.run(0.13);
    }
    expect(taps).toBeGreaterThanOrEqual(escapeTaps);
    expect(taps).toBeLessThan(escapeTaps * 1.4);
    expect(f.events.some((e) => e.type === 'throw' && e.escaped)).toBe(true);
    // Toccare più in fretta di quanto si possa non aiuta.
    const g = edge('bot');
    g.run(0.8, {}, { struggle: true });
    expect(g.me.carrying).toBe(g.bot.id);
  });

  it('una pecora vera si tiene quanto si vuole, poi si può ancora dare ai lupi', () => {
    const f = edge('wool');
    f.run(90, up);
    expect(f.me.carrying).toBe(f.wool.id);
    f.step({ ...up, grab: true });
    f.run(4);
    expect(f.wool.alive).toBe(false);
  });

  it('un bot sicuro del suo sospettato lo porta dai lupi; uno poco convinto no', () => {
    for (const [doubt, fate] of [[200, true], [0, false]] as const) {
      const f = field();
      const x = f.sim.world.halfW - 5;
      f.at(f.bot, x, 0);
      f.at(f.wool, x + 1.2, 0);
      const brain = new BotBrain(f.bot.id, f.cfg.bots.difficulty.medium, new Rng(3), f.cfg, f.sim.world);
      const think = (): Command => brain.think(f.sim.botView(f.bot.id), f.sim.dt);
      think();
      const memory = brain.mind;
      memory.suspicionOf = () => doubt;
      f.step({}, { grab: true });
      for (let i = 0; i < 30 * 16; i++) f.step({}, think());
      expect(!f.wool.alive, `sospetto ${doubt}`).toBe(fate);
    }
  });

  it('chi è fuori resta fuori e la cadenza del gioco non cambia: due partite uguali danno lo stesso risultato', () => {
    const play = () => {
      const f = edge('wool');
      f.run(2.6, up);
      f.step({ ...up, grab: true });
      f.run(4);
      return [f.wool.x, f.wool.z, f.wool.deathTime];
    };
    expect(play()).toEqual(play());
  });
});
