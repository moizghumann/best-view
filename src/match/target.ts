import { Ray, Vector3 } from 'three';
import type { Solid } from './solid.ts';

/** Metres. A view does not aim at what is right in front of its lens. */
const NEAREST = 1.5;

/**
 * What a view is looking at. A view through the lattice aims at the tower, not at the ground that
 * shows between the struts. When the middle of the view meets nothing, it is the point along the
 * view closest to the tower's centre line. Null when looking away.
 */
export function findTarget(
  from: Vector3, direction: Vector3, solid: Solid | null, center: Vector3, height: number,
): Vector3 | null {
  const byTower = new Vector3();
  new Ray(from, direction).distanceSqToSegment(
    center, center.clone().setY(center.y + height), byTower);
  const away = byTower.distanceTo(from);
  const hit = solid?.cast(from, direction, NEAREST);
  if (hit && !(away > NEAREST && solid!.inTower(byTower) && hit.distanceTo(from) > away)) return hit;
  return away > 0.01 ? byTower : null;
}
