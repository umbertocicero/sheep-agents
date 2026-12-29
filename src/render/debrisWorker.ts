import initJolt from 'jolt-physics/wasm';
import wasm from 'jolt-physics/jolt-physics.wasm.wasm?url';
import { DebrisWorld, type Launch, type Obstacle } from './debrisWorld';

/** Dal gioco alla fisica. */
export type ToDebris =
  | { t: 'reset'; obstacles: Obstacle[] }
  | { t: 'burst'; prop: number; left: Obstacle | null; pieces: Launch[] }
  | { t: 'remove'; id: number }
  | { t: 'step'; dt: number; flock: Float32Array };
/** Dalla fisica al gioco: pronta, oppure le pose dopo un passo. */
export type FromDebris = 'ready' | Float32Array;

const port = self as unknown as { postMessage(m: FromDebris, move?: Transferable[]): void; onmessage: ((e: MessageEvent<ToDebris>) => void) | null };

// Un errore dentro una promessa non arriverebbe a `onerror` di chi ha creato il worker.
const world = initJolt({ locateFile: () => wasm }).then((J) => new DebrisWorld(J));
world.then(() => port.postMessage('ready'), (e) => setTimeout(() => { throw e; }));

port.onmessage = async ({ data: m }) => {
  const w = await world;
  if (m.t === 'reset') w.reset(m.obstacles);
  else if (m.t === 'burst') w.burst(m.prop, m.left, m.pieces);
  else if (m.t === 'remove') w.remove(m.id);
  else {
    const poses = w.step(m.dt, m.flock);
    port.postMessage(poses, [poses.buffer]);
  }
};
