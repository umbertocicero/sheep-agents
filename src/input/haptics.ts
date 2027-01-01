import { device } from './device';

/** Vibrazioni in millisecondi, alternate a pause. */
const BUZZ = {
  tap: 8,
  run: 14,
  shot: 30,
  caught: [40, 50, 40],
} as const;

/** Un colpetto sotto il dito, dove il telefono lo permette: Safari su iPhone non offre la vibrazione alle pagine. */
export function buzz(kind: keyof typeof BUZZ): void {
  if (device.pc || typeof navigator === 'undefined') return;
  navigator.vibrate?.(BUZZ[kind] as number | number[]);
}
