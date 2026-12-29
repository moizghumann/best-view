import { MathUtils, Vector3 } from 'three';
import type { View } from './picker.ts';

/** A place on the tower that a view shows, and how much it counts. */
export interface Spot { at: Vector3; weight: number }

/** At most this many spots stand for a view. More make no difference to which photo wins. */
const MOST = 120;
/** What is in the middle counts most. This far out, as a share of the frame, it counts 0.6 as much. */
const MIDDLE = 0.5;
/** The far side of the lattice shows through the near side, so it counts, but less. */
const FAR_SIDE = 0.3;
const NEAREST = 0.5;

/** Everything of the tower that a view shows, out of `cells`: places spread evenly over the tower. */
export function spotsIn(view: View, cells: Vector3[], center: Vector3): Spot[] {
  const right = new Vector3(1, 0, 0).applyQuaternion(view.quaternion);
  const up = new Vector3(0, 1, 0).applyQuaternion(view.quaternion);
  const ahead = new Vector3(0, 0, -1).applyQuaternion(view.quaternion);
  const t = Math.tan(view.vfov / 2);
  const to = new Vector3();
  const spots: Spot[] = [];
  for (const at of cells) {
    to.copy(at).sub(view.position);
    const depth = to.dot(ahead);
    if (depth < NEAREST) continue;
    const x = to.dot(right) / (depth * t * view.aspect);
    const y = to.dot(up) / (depth * t);
    if (Math.abs(x) > 1 || Math.abs(y) > 1) continue;
    const [outX, outZ] = [at.x - center.x, at.z - center.z];
    const facing = -(outX * to.x + outZ * to.z) / ((Math.hypot(outX, outZ) + 1) * to.length());
    spots.push({
      at,
      // The nearer it is, the more of the picture it fills.
      weight: Math.exp(-(x * x + y * y) / (2 * MIDDLE ** 2)) / depth ** 2
        * MathUtils.lerp(FAR_SIDE, 1, MathUtils.smoothstep(facing, -0.6, 0.6)),
    });
  }
  const step = Math.ceil(spots.length / MOST);
  return step > 1 ? spots.filter((_, i) => i % step === 0) : spots;
}
