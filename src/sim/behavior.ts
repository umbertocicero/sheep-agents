import * as Math from './exactMath';
import type { Config } from '../config';
import { clamp, lerp, type Vec2 } from './math';
import type { Rng } from './rng';
import type { PanicKind } from './types';
import { newSteer, type SteerMemory, type World } from './world';

export interface NeighborLike {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

export interface Intent {
  vx: number;
  vz: number;
  graze: boolean;
  bleat: boolean;
  headYawRel: number;
  headPitch: number;
}

export interface CalmOptions {
  straightWalkChance: number;
  wanderOffChance: number;
}

/** Quanti posti guarda prima di scegliere dove andare, uscendo dalla calca. */
const ROOM_TRIES = 12;

/** Da quanto lontano punta dritta all'acqua (m). */
const DRINK_RUNUP = 1.4;

type CalmState = 'graze' | 'idle' | 'walk' | 'drink';

/**
 * Comportamento "da pecora tranquilla": bruca, cammina, si ferma, si guarda
 * intorno, bela e beve. Include separazione, coesione e allineamento.
 */
export class CalmBrain {
  state: CalmState = 'idle';
  private until = 0;
  private tx = 0;
  private tz = 0;
  private speedF = 1;
  private lookUntil = 0;
  private headYaw = 0;
  private headPitch = 0;
  /** Va a bere in due tempi: prima di fronte al posto scelto, poi dritta all'acqua, così ci arriva col muso. */
  private drinkStep: 'go' | 'close' | 'sip' = 'go';
  private spot: Vec2 = { x: 0, z: 0 };
  /** Sosta lungo la strada: quando comincia e quando finisce. */
  private rest = { from: 0, until: 0 };
  /** Quante volte riprova se la strada è chiusa. */
  private retries = 0;
  private straight = false;
  private readonly steering = newSteer();
  /** Quanto si è avvicinata alla meta, e quando: se è bloccata lascia perdere. */
  private bestDist = Infinity;
  private progressAt = 0;
  /** Da quando è nella calca; null se ha spazio. */
  private crowdedSince: number | null = null;

  constructor(private readonly rng: Rng, private readonly cfg: Config) {}

  reset(now: number, state: CalmState = 'idle'): void {
    this.state = state;
    this.until = now + this.rng.range(this.cfg.behavior.idleMin, this.cfg.behavior.idleMax);
    this.drinkStep = 'go';
    this.lookUntil = 0;
    this.crowdedSince = null;
  }

  /** Forza uno stato (usato dai bot per correggersi). */
  get currentState(): CalmState {
    return this.state;
  }

  update(
    now: number,
    dt: number,
    self: { x: number; z: number; yaw: number },
    neighbors: readonly NeighborLike[],
    world: World,
    opts: CalmOptions,
  ): Intent {
    const b = this.cfg.behavior;
    const f = this.cfg.flock;
    let cx = 0;
    let cz = 0;
    let n = 0;
    let ax = 0;
    let az = 0;
    let sepX = 0;
    let sepZ = 0;
    let nearest = Infinity;
    let close = 0;
    let gx = 0;
    let gz = 0;
    for (const nb of neighbors) {
      const dx = nb.x - self.x;
      const dz = nb.z - self.z;
      const d = Math.hypot(dx, dz);
      if (d < 1e-4) continue;
      gx += nb.x;
      gz += nb.z;
      if (d < nearest) nearest = d;
      if (d < b.crowdRadius) close++;
      if (d < f.neighborRadius) {
        cx += nb.x;
        cz += nb.z;
        ax += nb.vx;
        az += nb.vz;
        n++;
      }
      if (d < f.separationRadius) {
        const w = (f.separationRadius - d) / f.separationRadius;
        sepX -= (dx / d) * w;
        sepZ -= (dz / d) * w;
      }
    }
    if (n > 0) {
      cx /= n;
      cz /= n;
      ax /= n;
      az /= n;
    }
    const total = neighbors.length;
    let bleat = false;
    if (close < b.crowdCount) this.crowdedSince = null;
    else this.crowdedSince ??= now;

    if (now >= this.until) {
      const isolated = nearest > f.isolationDistance;
      const room = this.crowdedSince !== null && this.rng.chance((now - this.crowdedSince) / b.crowdPatience) ? this.findRoom(self, neighbors, world) : null;
      let next: CalmState;
      const r = this.rng.next() * (b.weightGraze + b.weightIdle + b.weightWalk);
      if (room || (isolated && total > 0)) next = 'walk';
      else if (r < b.weightGraze) next = 'graze';
      else if (r < b.weightGraze + b.weightIdle) next = 'idle';
      else next = 'walk';

      const nearTrough = world.troughSpots.some((s) => Math.hypot(s.x - self.x, s.z - self.z) < b.drinkRange);
      if (!room && !isolated && nearTrough && this.rng.chance(b.drinkChance) && this.pickSpot(neighbors, world)) next = 'drink';

      if (next !== this.state && this.rng.chance(b.bleatOnChange)) bleat = true;
      this.state = next;
      this.drinkStep = 'go';
      this.straight = false;
      this.bestDist = Infinity;
      this.progressAt = now;

      if (next === 'graze') {
        this.until = now + this.rng.range(b.grazeMin, b.grazeMax);
      } else if (next === 'idle') {
        this.until = now + this.rng.range(b.idleMin, b.idleMax);
      } else if (next === 'drink') {
        this.tx = this.spot.x;
        this.tz = this.spot.z - DRINK_RUNUP;
        this.until = now + 35;
        this.rest = { from: now + b.drinkLeg, until: 0 };
        this.retries = 2;
        this.speedF = this.rng.range(b.walkSpeedMin, b.walkSpeedMax);
      } else if (room) {
        this.speedF = this.rng.range(b.walkSpeedMin, b.walkSpeedMax);
        this.walkTo(now, self, room);
      } else {
        this.chooseWalk(now, self, isolated && total > 0, n > 0 ? cx : gx / Math.max(1, total), n > 0 ? cz : gz / Math.max(1, total), n > 0 || total > 0, world, opts);
      }
    }

    if (this.state !== 'graze' && this.state !== 'drink' && this.rng.chance(b.bleatPerSecond * dt)) bleat = true;

    let vx = 0;
    let vz = 0;
    let graze = false;

    const sipping = this.state === 'drink' && this.drinkStep === 'sip';
    if (this.state === 'drink' && this.drinkStep === 'go' && now >= this.rest.from) {
      if (this.rest.until === 0) this.rest.until = now + this.rng.range(b.drinkRestMin, b.drinkRestMax);
      else if (now >= this.rest.until) this.rest = { from: now + b.drinkLeg, until: 0 };
      this.progressAt = now;
    }
    const resting = this.state === 'drink' && this.rest.until > now;

    if (this.state === 'walk' || (this.state === 'drink' && !sipping && !resting)) {
      const dx = this.tx - self.x;
      const dz = this.tz - self.z;
      const d = Math.hypot(dx, dz);
      if (d < this.bestDist - 0.25) {
        this.bestDist = d;
        this.progressAt = now;
      }
      const blocked = now - this.progressAt > b.giveUpTime;
      const closing = this.state === 'drink' && this.drinkStep === 'close';
      if (blocked && this.state === 'drink' && !closing && this.retries-- > 0) {
        // Strada chiusa dalle altre: bruca un momento e riprova.
        this.rest = { from: now, until: 0 };
        this.bestDist = Infinity;
        this.progressAt = now;
      } else if (d < (closing ? 0.12 : 0.45) || now > this.until || blocked) {
        const arrived = this.state === 'drink' && !blocked && now <= this.until;
        if (arrived && closing) {
          this.drinkStep = 'sip';
          this.until = now + this.rng.range(b.drinkMin, b.drinkMax);
        } else if (arrived && this.pickSpot(neighbors, world, this.spot)) {
          // Se intanto le hanno preso il posto ne ha scelto un altro, e ci va da davanti.
          const taken = this.spot.x !== this.tx;
          if (!taken) this.drinkStep = 'close';
          this.tx = this.spot.x;
          this.tz = this.spot.z - (taken ? DRINK_RUNUP : 0);
          this.bestDist = Infinity;
          this.progressAt = now;
        } else {
          this.state = 'idle';
          this.until = now + this.rng.range(b.idleMin, b.idleMax);
        }
      } else if (d > 1e-4) {
        const sp = f.walkSpeed * this.speedF * clamp(d / 0.8, 0.35, 1);
        const [ox, oz] = world.steer(this.steering, self.x, self.z, (dx / d) * sp, (dz / d) * sp, this.tx, this.tz);
        vx = ox + sepX * f.separationWeight * 0.6 + (this.straight ? 0 : ax * f.alignmentWeight * 0.3);
        vz = oz + sepZ * f.separationWeight * 0.6 + (this.straight ? 0 : az * f.alignmentWeight * 0.3);
        const l = Math.hypot(vx, vz);
        const max = f.walkSpeed;
        if (l > max) {
          vx = (vx / l) * max;
          vz = (vz / l) * max;
        }
      }
    } else if (!sipping) {
      // Fermi: solo una leggera separazione per non sovrapporsi.
      vx = sepX * f.separationWeight * 0.35;
      vz = sepZ * f.separationWeight * 0.35;
    }

    if (this.state === 'graze' || sipping || resting) {
      graze = true;
      this.headPitch = -1.0;
      if (now >= this.lookUntil) {
        this.headYaw = this.rng.range(-0.25, 0.25) * (sipping ? 0.4 : 1);
        this.lookUntil = now + this.rng.range(1.5, 4);
      }
    } else if (now >= this.lookUntil) {
      const walking = this.state === 'walk' || this.state === 'drink';
      if (!walking && this.rng.chance(b.turnAroundChance)) {
        this.headYaw = (this.rng.chance(0.5) ? -1 : 1) * this.rng.range(2.0, 2.6);
      } else {
        const range = walking ? b.walkLookRange : b.lookRange;
        this.headYaw = this.rng.range(-range, range);
      }
      this.headPitch = this.rng.range(-0.15, 0.25);
      this.lookUntil = now + this.rng.range(b.lookMin, b.lookMax);
    }

    return { vx, vz, graze, bleat, headYawRel: this.headYaw, headPitch: this.headPitch };
  }

  /** Sceglie un posto libero all'abbeveratoio, se può `keep`. Falso se sono tutti occupati. */
  private pickSpot(neighbors: readonly NeighborLike[], world: World, keep?: Vec2): boolean {
    const free = world.troughSpots.filter((s) => !neighbors.some((o) => Math.hypot(o.x - s.x, o.z - s.z) < 0.9));
    if (!free.length) return false;
    this.spot = keep && free.includes(keep) ? keep : this.rng.pick(free);
    return true;
  }

  private chooseWalk(
    now: number,
    self: Vec2,
    isolated: boolean,
    cx: number,
    cz: number,
    hasCentroid: boolean,
    world: World,
    opts: CalmOptions,
  ): void {
    const b = this.cfg.behavior;
    this.speedF = this.rng.range(b.walkSpeedMin, b.walkSpeedMax);
    this.straight = this.rng.chance(opts.straightWalkChance);
    const wander = !isolated && this.rng.chance(opts.wanderOffChance);
    let dist = this.rng.range(b.walkDistMin, b.walkDistMax);
    if (this.straight) dist *= 2.8;
    let ang = this.rng.range(0, Math.PI * 2);
    let tx = self.x + Math.sin(ang) * dist;
    let tz = self.z + Math.cos(ang) * dist;
    if (hasCentroid) {
      const dcx = cx - self.x;
      const dcz = cz - self.z;
      const dc = Math.hypot(dcx, dcz);
      if (isolated) {
        tx = cx + this.rng.range(-2, 2);
        tz = cz + this.rng.range(-2, 2);
      } else if (wander && dc > 0.1) {
        ang = Math.atan2(-dcx, -dcz) + this.rng.range(-0.5, 0.5);
        const far = dist * 2.2;
        tx = self.x + Math.sin(ang) * far;
        tz = self.z + Math.cos(ang) * far;
      } else if (dc > 4) {
        tx = (tx + cx) / 2;
        tz = (tz + cz) / 2;
      }
    }
    this.walkTo(now, self, world.clampInside(tx, tz, 1.5));
  }

  /** Il posto più vicino con un po' di spazio attorno, senza finire isolata. Null se non ne vede. */
  private findRoom(self: Vec2, neighbors: readonly NeighborLike[], world: World): Vec2 | null {
    const b = this.cfg.behavior;
    let best: Vec2 | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < ROOM_TRIES; i++) {
      const ang = this.rng.range(0, Math.PI * 2);
      const dist = this.rng.range(b.walkDistMin, b.walkDistMax);
      const p = world.clampInside(self.x + Math.sin(ang) * dist, self.z + Math.cos(ang) * dist, 1.5);
      const walked = Math.hypot(p.x - self.x, p.z - self.z);
      if (walked >= bestDist || world.resolveCircle({ ...p }, world.sheepRadius)) continue;
      let nearest = Infinity;
      for (const o of neighbors) nearest = Math.min(nearest, Math.hypot(o.x - p.x, o.z - p.z));
      if (nearest < b.roomMin || nearest > b.roomMax) continue;
      best = p;
      bestDist = walked;
    }
    return best;
  }

  private walkTo(now: number, self: Vec2, c: Vec2): void {
    this.tx = c.x;
    this.tz = c.z;
    const travel = Math.hypot(this.tx - self.x, this.tz - self.z) / Math.max(0.3, this.cfg.flock.walkSpeed * this.speedF);
    this.until = now + Math.max(1.5, travel * 1.6 + 1);
  }
}

interface Fright extends Vec2 {
  kind: PanicKind;
}

export interface PanicMemory {
  fleeAngle: number;
  zigUntil: number;
  targetZ: number;
  targetX: number;
  steering: SteerMemory;
}

export function newPanicMemory(rng: Rng, cfg: Config): PanicMemory {
  return {
    fleeAngle: rng.range(-cfg.panic.shotSpread, cfg.panic.shotSpread),
    zigUntil: 0,
    targetZ: rng.range(-1, 1),
    targetX: rng.range(-1, 1),
    steering: newSteer(),
  };
}

export interface PanicDesire {
  vx: number;
  vz: number;
  run: boolean;
  /** Punto da guardare (o null = guarda avanti). */
  look: Vec2 | null;
}

/**
 * Risposta "corretta" a un evento di panico. Usata dalle pecore normali e
 * imitata dai bot (con i loro errori).
 */
export function panicDesire(
  kind: PanicKind,
  ev: Vec2,
  self: Vec2,
  now: number,
  world: World,
  centroid: Vec2 | null,
  mem: PanicMemory,
  rng: Rng,
  cfg: Config,
): PanicDesire {
  const f = cfg.flock;
  const p = cfg.panic;
  const toward = (tx: number, tz: number, speed: number): [number, number] => {
    const dx = tx - self.x;
    const dz = tz - self.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-4) return [0, 0];
    return world.steer(mem.steering, self.x, self.z, (dx / d) * speed, (dz / d) * speed, tx, tz);
  };

  /** Fuga senza una meta precisa: scivola lungo i recinti e aggira gli ostacoli. */
  const flee = (vx: number, vz: number): [number, number] => {
    const [ox, oz] = world.slide(self.x, self.z, vx, vz);
    return world.steer(mem.steering, self.x, self.z, ox, oz, self.x + ox * 2, self.z + oz * 2);
  };

  switch (kind) {
    case 'bark': {
      const c = centroid ?? self;
      const dx = c.x - self.x;
      const dz = c.z - self.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.6) return { vx: 0, vz: 0, run: false, look: ev };
      const sp = Math.min(f.trotSpeed, d * 1.2);
      const [vx, vz] = flee((dx / d) * sp, (dz / d) * sp);
      return { vx, vz, run: true, look: null };
    }
    case 'thunder': {
      const bf = world.barnFront;
      const tx = bf.x - 1.5 + mem.targetX * 1.5;
      const tz = bf.z + mem.targetZ * 4;
      const d = Math.hypot(tx - self.x, tz - self.z);
      if (d < p.barnHuddleRadius) {
        const [vx, vz] = toward(tx, tz, Math.min(f.trotSpeed, d * 0.6));
        return { vx, vz, run: d > 3, look: null };
      }
      const [vx, vz] = toward(tx, tz, f.runSpeed);
      return { vx, vz, run: true, look: null };
    }
    case 'bolt':
    case 'rock': {
      const dx = self.x - ev.x;
      const dz = self.z - ev.z;
      const d = Math.hypot(dx, dz);
      // Lontana abbastanza: si ferma e guarda indietro.
      if (d > lerp(p.boltMin, p.boltMax, (mem.targetX + 1) / 2)) return { vx: 0, vz: 0, run: false, look: ev };
      const a = (d < 0.1 ? mem.targetZ * Math.PI : Math.atan2(dx, dz)) + mem.targetZ * p.boltSpread;
      const [vx, vz] = flee(Math.sin(a) * f.runSpeed, Math.cos(a) * f.runSpeed);
      return { vx, vz, run: true, look: null };
    }
    case 'shot': {
      if (now >= mem.zigUntil) {
        mem.fleeAngle = rng.range(-p.shotSpread, p.shotSpread);
        mem.zigUntil = now + rng.range(p.shotZigMin, p.shotZigMax);
      }
      let dx = self.x - ev.x;
      let dz = self.z - ev.z;
      const d = Math.hypot(dx, dz) || 1;
      dx /= d;
      dz /= d;
      const c = Math.cos(mem.fleeAngle);
      const s = Math.sin(mem.fleeAngle);
      const rx = dx * c - dz * s;
      const rz = dx * s + dz * c;
      const sp = d > 25 ? f.trotSpeed : f.runSpeed;
      const [vx, vz] = flee(rx * sp, rz * sp);
      return { vx, vz, run: true, look: null };
    }
  }
}

/** Caduto dal cielo in mezzo al gregge: si scappa a cerchio. */
const fromSky = (k: PanicKind): boolean => k === 'bolt' || k === 'rock';

/** Con uno spavento già in corso ne arriva un altro: continua a seguire il primo? Tra due spari conta il più vicino. */
export function keepsFleeing(old: Fright, ev: Fright, self: Vec2, rng: Rng, cfg: Config): boolean {
  const e = cfg.panic.events;
  const far = (p: Vec2): number => Math.hypot(p.x - self.x, p.z - self.z);
  const fromPoint = (k: PanicKind): boolean => k === 'shot' || fromSky(k);
  if (fromPoint(ev.kind)) {
    if (far(ev) < e.closeShot) return false;
    if (fromPoint(old.kind)) return far(old) < far(ev);
  }
  return rng.chance(e.hold);
}

/** È già dove lo spavento porta tutte: lì stare ferme è normale. */
export function panicSettled(kind: PanicKind, ev: Vec2, self: Vec2, world: World, cfg: Config): boolean {
  const p = cfg.panic;
  if (kind === 'thunder') return Math.hypot(self.x - world.barnFront.x, self.z - world.barnFront.z) < p.barnHuddleRadius + 2;
  return fromSky(kind) && Math.hypot(self.x - ev.x, self.z - ev.z) > p.boltMin - 1;
}
