import type { Vector3 } from 'three';

/** Metres from the centre line within which a point belongs to the tower. */
const ON_TOWER = 8;
const SIDES = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** The compass side that `to` lies on, seen from `from`. North is -z and east is +x. */
export function side(from: Vector3, to: Vector3): string {
  const bearing = Math.atan2(to.x - from.x, from.z - to.z);
  return SIDES[(Math.round(bearing / (Math.PI / 4)) + 8) % 8]!;
}

/** What the photo shows, in words: how high up the tower and from which side, or how far from it. */
export function describe(target: Vector3, center: Vector3, camera: Vector3): string {
  const out = Math.hypot(target.x - center.x, target.z - center.z);
  const up = Math.max(Math.round(target.y), 0);
  if (out > ON_TOWER) return `${Math.round(out)} m ${side(center, target)} of the tower`;
  return up < 2
    ? `The foot of the tower, from the ${side(center, camera)}`
    : `${up} m up the tower, from the ${side(center, camera)}`;
}
