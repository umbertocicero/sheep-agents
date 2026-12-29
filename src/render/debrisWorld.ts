import type JoltFactory from 'jolt-physics/wasm';

type Jolt = Awaited<ReturnType<typeof JoltFactory>>;
type Body = InstanceType<Jolt['Body']>;

/** Forma di un corpo: scatola, o cilindro con l'asse lungo Y (`half`: raggio, mezza lunghezza, raggio). */
export interface Solid {
  shape: 'box' | 'drum';
  half: readonly [number, number, number];
  p: readonly [number, number, number];
  q: readonly [number, number, number, number];
}

/** Ciò che sta fermo nel pascolo. `prop`: posizione in `World.props`, o -1 se non si rompe. */
export interface Obstacle extends Solid {
  prop: number;
}

/** Un rottame che parte: velocità (m/s), rotazione (rad/s) e massa (kg). */
export interface Launch extends Solid {
  id: number;
  mass: number;
  v: readonly [number, number, number];
  w: readonly [number, number, number];
}

/** Numeri per rottame in `poses`: id, posizione, rotazione, 1 se si muove ancora. */
export const POSE = 9;
/** Raggio di una pecora contro i rottami (m). */
const SHEEP = 0.5;
const STEP = 1 / 60;
const STILL = 0;
const MOVING = 1;

/**
 * La fisica dei rottami, con Jolt: gira in un worker (`debrisWorker.ts`) e non sa niente della partita.
 * È solo grafica: la simulazione non la vede, quindi non deve essere uguale su tutti i telefoni.
 */
export class DebrisWorld {
  private readonly jolt;
  private readonly bodies;
  private readonly pieces = new Map<number, Body>();
  private readonly statics = new Map<number, Body[]>();
  private readonly flock: Body[] = [];
  private readonly at;
  private readonly turn;
  private owed = 0;

  constructor(private readonly J: Jolt) {
    const s = new J.JoltSettings();
    // Quanto basta a qualche decina di rottami: i valori di partenza occupano molta più memoria.
    s.mMaxBodies = 512;
    s.mMaxBodyPairs = 2048;
    s.mMaxContactConstraints = 1024;
    s.mMaxWorkerThreads = 0;
    const pairs = new J.ObjectLayerPairFilterTable(2);
    pairs.EnableCollision(STILL, MOVING);
    pairs.EnableCollision(MOVING, MOVING);
    const layers = new J.BroadPhaseLayerInterfaceTable(2, 2);
    layers.MapObjectToBroadPhaseLayer(STILL, new J.BroadPhaseLayer(0));
    layers.MapObjectToBroadPhaseLayer(MOVING, new J.BroadPhaseLayer(1));
    s.mObjectLayerPairFilter = pairs;
    s.mBroadPhaseLayerInterface = layers;
    s.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(layers, 2, pairs, 2);
    this.jolt = new J.JoltInterface(s);
    J.destroy(s);
    this.bodies = this.jolt.GetPhysicsSystem().GetBodyInterface();
    this.at = new J.RVec3(0, 0, 0);
    this.turn = new J.Quat(0, 0, 0, 1);
    this.add({ shape: 'box', half: [90, 1, 90], p: [0, -1, 0], q: [0, 0, 0, 1] }, 0);
  }

  private add(s: Solid, mass: number, motion = this.J.EMotionType_Static, launch?: Launch): Body {
    const { J } = this;
    let shape;
    if (s.shape === 'drum') shape = new J.CylinderShape(s.half[1], s.half[0], 0.02);
    else {
      const half = new J.Vec3(...s.half);
      shape = new J.BoxShape(half, Math.min(0.03, Math.min(...s.half) * 0.5));
      J.destroy(half);
    }
    this.at.Set(...s.p);
    this.turn.Set(...s.q);
    const c = new J.BodyCreationSettings(shape, this.at, this.turn, motion, motion === J.EMotionType_Static ? STILL : MOVING);
    c.mFriction = 0.7;
    c.mRestitution = launch ? 0.35 : 0.1;
    if (launch) {
      c.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia;
      c.mMassPropertiesOverride.mMass = mass;
      c.mLinearVelocity.Set(...launch.v);
      c.mAngularVelocity.Set(...launch.w);
      // L'erba frena: una ruota non deve attraversare tutto il pascolo.
      c.mLinearDamping = 0.25;
      c.mAngularDamping = 0.6;
      c.mMaxLinearVelocity = 14;
    }
    const body = this.bodies.CreateBody(c);
    J.destroy(c);
    this.bodies.AddBody(body.GetID(), J.EActivation_Activate);
    return body;
  }

  private drop(body: Body): void {
    this.bodies.RemoveBody(body.GetID());
    this.bodies.DestroyBody(body.GetID());
  }

  /** Pascolo nuovo: via i rottami di prima. */
  reset(obstacles: readonly Obstacle[]): void {
    for (const b of this.pieces.values()) this.drop(b);
    for (const list of this.statics.values()) for (const b of list) this.drop(b);
    this.pieces.clear();
    this.statics.clear();
    this.owed = 0;
    for (const o of obstacles) this.statics.set(o.prop, [...(this.statics.get(o.prop) ?? []), this.add(o, 0)]);
  }

  /** Un oggetto si è rotto: al suo posto resta `left` (niente, se non ingombra più) e partono i pezzi. */
  burst(prop: number, left: Obstacle | null, pieces: readonly Launch[]): void {
    for (const b of this.statics.get(prop) ?? []) this.drop(b);
    this.statics.delete(prop);
    if (left) this.statics.set(prop, [this.add(left, 0)]);
    // Chi era appoggiato su ciò che è crollato deve cadere: da addormentato resterebbe a mezz'aria.
    for (const b of this.pieces.values()) this.bodies.ActivateBody(b.GetID());
    for (const l of pieces) this.pieces.set(l.id, this.add(l, l.mass, this.J.EMotionType_Dynamic, l));
  }

  remove(id: number): void {
    const b = this.pieces.get(id);
    if (!b) return;
    this.drop(b);
    this.pieces.delete(id);
  }

  /** Avanza di `dt` secondi. `flock`: x, y, z di ogni pecora, che i rottami urtano. Restituisce le pose. */
  step(dt: number, flock: Float32Array): Float32Array {
    const { J, bodies } = this;
    this.owed = Math.min(0.1, this.owed + dt);
    const n = Math.floor(this.owed / STEP + 1e-6);
    if (n > 0) {
      this.owed -= n * STEP;
      this.turn.Set(0, 0, 0, 1);
      for (let i = 0; i * 3 < flock.length; i++) {
        const [x, y, z] = [flock[i * 3], flock[i * 3 + 1] + SHEEP + 0.05, flock[i * 3 + 2]];
        const b = (this.flock[i] ??= this.add({ shape: 'drum', half: [SHEEP, SHEEP, SHEEP], p: [x, y, z], q: [0, 0, 0, 1] }, 0, J.EMotionType_Kinematic));
        const was = b.GetPosition();
        this.at.Set(x, y, z);
        // Chi riappare altrove (o torna dopo una pausa) non deve spazzare via ciò che trova in mezzo.
        if (Math.hypot(was.GetX() - x, was.GetZ() - z) > 1.2) bodies.SetPosition(b.GetID(), this.at, J.EActivation_Activate);
        else bodies.MoveKinematic(b.GetID(), this.at, this.turn, n * STEP);
      }
      for (let i = 0; i < n; i++) this.jolt.Step(STEP, 1);
    }
    const out = new Float32Array(this.pieces.size * POSE);
    let k = 0;
    for (const [id, b] of this.pieces) {
      const p = b.GetPosition();
      const q = b.GetRotation();
      out.set([id, p.GetX(), p.GetY(), p.GetZ(), q.GetX(), q.GetY(), q.GetZ(), q.GetW(), b.IsActive() ? 1 : 0], k);
      k += POSE;
    }
    return out;
  }
}
