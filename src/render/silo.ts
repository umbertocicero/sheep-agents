import * as THREE from 'three';
import { at } from './geometry';
import { box, tint, turned } from './soft';
import { SKIN, skin } from './surface';

/** Silo rosso con la cupola chiara, in piedi nell'origine: si vede da lontano, sopra le colline. */
export function siloGeometries(): THREE.BufferGeometry[] {
  const [R, H] = [2.6, 11];
  const parts = [skin(SKIN.paint, tint(turned([[R * 1.04, 0], [R, 0.4], [R, H]], 24), 0xc4402f, 0.03, 2))];
  // Cerchi di ferro che lo stringono, poi la cupola.
  for (let i = 1; i < 7; i++) parts.push(tint(turned([[R, -0.12], [R * 1.035, -0.07], [R * 1.035, 0.07], [R, 0.12]], 24).translate(0, (i * H) / 7, 0), 0xa23324, 0, i));
  parts.push(tint(turned([[R * 1.08, H - 0.15], [R * 1.1, H + 0.1], [R * 0.98, H + 0.9], [R * 0.72, H + 1.7], [R * 0.36, H + 2.2], [0.001, H + 2.35]], 24), 0xdfe5ea, 0.03, 9));
  parts.push(tint(at(box(0.9, H - 0.6, 0.35), 0, H / 2, R), 0xe9e4d8, 0.03, 4));
  return parts;
}
