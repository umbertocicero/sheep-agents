import { describe, expect, it } from 'vitest';
import { Review, type Outcome } from '../src/game/review';
import { Suspicion, type TellName } from '../src/game/suspicion';
import { LabMatch } from '../src/lab/labMatch';
import type { SimEvent } from '../src/sim/types';

const DT = 1 / 30;
const ME = 1;
const ANNA = 2;
const names = new Map([[ME, 'Io'], [ANNA, 'Anna'], [3, 'Bruno']]);

/** Una partita raccontata a mano: `go` fa passare il tempo, `say` fa succedere qualcosa. */
function story() {
  const r = new Review(ME);
  const sheep = [1, 2, 3, 4].map((id) => ({ id, alive: true, agent: id < 4 ? { aimT: 0 } : null }));
  let now = 0;
  return {
    sheep,
    go(seconds: number, tell: TellName | null = null) {
      for (let i = 0; i < Math.round(seconds / DT); i++) r.tick(DT, (now += DT), tell, sheep);
    },
    say: (e: SimEvent) => r.note(e, now),
    shoot(hitId: number | null, dist = 5) {
      r.note({ type: 'shot', id: ME, x: 0, z: 0, tx: dist, ty: 1, tz: 0, hitId }, now);
      if (hitId !== null) r.note({ type: 'eliminated', id: hitId, by: ME, wasAgent: hitId < 4, x: 0, z: 0 }, now);
    },
    die: (wolves = false) => r.note({ type: 'eliminated', id: ME, by: ANNA, wasAgent: true, x: 0, z: 0, wolves }, now),
    end: (o: Partial<Outcome> = {}) => r.finish({ won: false, names, ...o }),
  };
}

describe('azioni migliori ed errori', () => {
  it('racconta le uccisioni con la loro dote più rara', () => {
    const s = story();
    s.go(10);
    s.shoot(ANNA, 25);
    s.go(30);
    s.sheep[2].agent!.aimT = 1;
    s.go(1);
    s.shoot(3);
    const { best, mistakes } = s.end();
    expect(best.map((b) => b.text)).toEqual(['You hit Anna from 25 metres', 'You beat Bruno to it: their gun was out']);
    expect(best[0].at).toBeCloseTo(10, 1);
    expect(mistakes).toEqual([]);
  });

  it('lupi, forbici, liberazione e vittoria senza sparare; mai più di tre', () => {
    const s = story();
    s.go(70);
    s.say({ type: 'shorn', id: ANNA, by: ME, x: 0, z: 0, agent: true });
    s.say({ type: 'throw', id: ME, by: 3, x: 0, z: 0, dropped: true, escaped: true });
    s.go(1);
    s.say({ type: 'eliminated', id: ANNA, by: ME, wasAgent: true, x: 0, z: 0, wolves: true });
    s.go(1);
    const { best } = s.end({ won: true });
    expect(best).toHaveLength(3);
    expect(best.map((b) => b.text)).toEqual(['You broke free from Bruno', 'You threw Anna to the wolves', 'You won without firing a shot']);
  });

  it('senza uccisioni resta il tempo passato senza errori', () => {
    const s = story();
    s.go(20, 'isolated');
    s.go(90);
    const { best } = s.end();
    expect(best.map((b) => b.text)).toEqual(['You blended in for 90 s without a slip']);
    expect(best[0].at).toBeCloseTo(20, 0);
  });

  it('mette per primo l’errore fatto subito prima di essere eliminati', () => {
    const s = story();
    s.shoot(4);
    s.shoot(4);
    s.go(20);
    s.go(1, 'dance');
    s.go(2);
    s.die();
    const { mistakes } = s.end();
    expect(mistakes[0]).toMatchObject({ text: 'You danced in front of the others', mark: 'Just before you were eliminated' });
    expect(mistakes[1]).toMatchObject({ text: 'You hit a real sheep', times: 2 });
    expect(mistakes.every((m) => m.tip)).toBe(true);
  });

  it('pistola in pugno, sparo appena fatto, lupi', () => {
    const gun = story();
    gun.sheep[0].agent!.aimT = 1;
    gun.go(1);
    gun.die();
    expect(gun.end().mistakes.map((m) => m.text)).toEqual(['You were caught with your gun out']);
    const shot = story();
    shot.go(1);
    shot.shoot(ANNA);
    shot.go(3);
    shot.die();
    expect(shot.end().mistakes.map((m) => m.text)).toEqual(['They got you 3 s after your shot']);
    const wolves = story();
    wolves.go(1);
    wolves.die(true);
    expect(wolves.end().mistakes.map((m) => m.text)).toEqual(['You ended up with the wolves']);
  });

  it('non rimprovera sciocchezze né lo scontro finale', () => {
    const s = story();
    s.go(1, 'isolated');
    s.shoot(null);
    s.go(30);
    s.say({ type: 'final' });
    for (let i = 0; i < 5; i++) s.shoot(null);
    s.die();
    expect(s.end().mistakes).toEqual([]);
  });

  it('dopo l’eliminazione non conta più niente', () => {
    const s = story();
    s.go(1);
    s.die(true);
    s.go(100);
    s.shoot(ANNA);
    expect(s.end().best).toEqual([]);
  });

  it('chi rientra a metà partita non risulta perfetto', () => {
    const r = new Review(ME);
    r.tick(DT, 80, null, []);
    expect(r.finish({ won: false, names }).complete).toBe(false);
  });

  it('in una partita vera non tocca la simulazione', () => {
    const plain = new LabMatch({ seed: 5, difficulty: 'medium', player: 'bot' });
    const seen = new LabMatch({ seed: 5, difficulty: 'medium', player: 'bot' });
    const me = seen.sim.player!;
    const review = new Review(me.id);
    const hint = new Suspicion(seen.cfg, seen.sim.world);
    // Basta il primo minuto e mezzo: una partita intera allungherebbe le prove.
    while (!seen.done && seen.sim.time < 90) {
      plain.step();
      for (const e of seen.step()) {
        if (e.type === 'panic') hint.onPanic(e.kind, e.x, e.z, seen.sim.time, e.faint);
        review.note(e, seen.sim.time);
      }
      if (me.alive) review.tick(DT, seen.sim.time, hint.tick(DT, seen.sim.time, seen.sim.toPublic(me), seen.sim.sheep, me.agent!.aimT > 0 || seen.sim.onlyAgents), seen.sim.sheep);
    }
    expect(seen.sim.time).toBe(plain.sim.time);
    expect(seen.sim.result).toEqual(plain.sim.result);
    expect(seen.sim.sheep.map((o) => [o.x, o.z])).toEqual(plain.sim.sheep.map((o) => [o.x, o.z]));
    const { best, mistakes } = review.finish({ won: seen.sim.result?.winnerId === me.id, names: new Map() });
    expect(best.length).toBeLessThanOrEqual(3);
    expect(mistakes.length).toBeLessThanOrEqual(3);
  });
});
