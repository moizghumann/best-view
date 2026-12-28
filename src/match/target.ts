import { Ray, Vector3 } from 'three';
import type { Solid } from './solid.ts';

/**
 * What a view is looking at. When the middle of the view meets nothing, it is the point along the
 * view closest to the tower's centre line. Null when looking away.
 */
export function findTarget(
  from: Vector3, direction: Vector3, solid: Solid | null, center: Vector3, height: number,
): Vector3 | null {
  const hit = solid?.cast(from, direction);
  if (hit) return hit;

  const onRay = new Vector3();
  new Ray(from, direction).distanceSqToSegment(
    center, center.clone().setY(center.y + height), onRay);
  return onRay.distanceTo(from) > 0.01 ? onRay : null;
}
