import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { CameraRig } from '../src/render/cameraRig';

const cfg = cloneConfig().camera;

/** Di quanti gradi si sposta dal mirino il punto puntato, estraendo e rimettendo via la pistola. */
function drift(overShoulder: boolean, yaw: number, pitch: number, dist: number, behind: THREE.Box3[] = []): number {
  const rig = new CameraRig(new THREE.PerspectiveCamera(), cfg);
  rig.overShoulder = overShoulder;
  rig.yaw = yaw;
  rig.pitch = pitch;
  for (let i = 0; i < 120; i++) rig.update(0, 0, false, behind, 1 / 60);
  const dir = new THREE.Vector3();
  const point = rig.camera.position.clone().addScaledVector(rig.camera.getWorldDirection(dir), dist);
  let worst = 0;
  for (const aiming of [true, false]) {
    for (let i = 0; i < 60; i++) {
      rig.update(0, 0, aiming, behind, 1 / 60);
      const off = rig.camera.getWorldDirection(dir).angleTo(point.clone().sub(rig.camera.position));
      worst = Math.max(worst, THREE.MathUtils.radToDeg(off));
    }
  }
  return worst;
}

describe('telecamera con il mouse', () => {
  it('estraendo la pistola il mirino resta sul punto puntato', () => {
    for (const yaw of [0, 1, -2.5]) {
      for (const pitch of [-0.1, 0.1, 0.38]) {
        for (const dist of [8, 15, 30]) {
          expect(drift(true, yaw, pitch, dist)).toBeLessThan(0.01);
          expect(drift(false, yaw, pitch, dist)).toBeGreaterThan(1);
        }
      }
    }
  });

  it('anche con una balla di fieno alle spalle', () => {
    const bale = new THREE.Box3(new THREE.Vector3(-3, 0, -4), new THREE.Vector3(3, 1.8, -2));
    expect(drift(true, 0, 0.1, 15, [bale])).toBeLessThan(0.01);
    expect(drift(false, 0, 0.1, 15, [bale])).toBeGreaterThan(5);
  });
});
