import { Vector3 } from 'three';
import type { Photo } from '../data/poses.ts';

export const WEIGHTS = { angle: 1 / 20, scale: 1, center: 0.5 };
export const SWITCH_MARGIN = 0.15;
const MAX_ANGLE = 60;   // degrees
const FRAME = 0.9;      // the target must be inside 90% of the frame
const DEG = 180 / Math.PI;

export interface View {
  position: Vector3;
  /** Radians. */
  vfov: number;
}

export interface Measure {
  /** Degrees between the view and the photo, seen from the target. */
  angle: number;
  /** How differently large the target appears. 0 is the same size. */
  scale: number;
  /** Where the target falls in the photo: -1 to 1, right and up. Null outside the frame. */
  inPhoto: { x: number; y: number } | null;
}

export function measure(photo: Photo, view: View, target: Vector3): Measure {
  const local = target.clone().sub(photo.position)
    .applyQuaternion(photo.quaternion.clone().invert());
  const t = Math.tan(photo.vfov / 2);
  const y = local.y / (-local.z * t);
  const x = local.x / (-local.z * t * photo.aspect);
  const inFront = local.z < 0;                             // else behind the photo's camera
  const inFrame = inFront && Math.abs(x) <= FRAME && Math.abs(y) <= FRAME;

  const toView = view.position.clone().sub(target);
  const toPhoto = photo.position.clone().sub(target);
  return {
    angle: toView.angleTo(toPhoto) * DEG,
    scale: Math.abs(Math.log(
      (toPhoto.length() * t) / (toView.length() * Math.tan(view.vfov / 2)))),
    inPhoto: inFrame ? { x, y } : null,
  };
}

/** How badly a photo matches the view. Lower is better; Infinity means it cannot be used. */
export function scorePhoto(photo: Photo, view: View, target: Vector3): number {
  const { angle, scale, inPhoto } = measure(photo, view, target);
  if (!inPhoto || angle > MAX_ANGLE) return Infinity;
  return angle * WEIGHTS.angle + scale * WEIGHTS.scale
    + Math.hypot(inPhoto.x, inPhoto.y) * WEIGHTS.center;
}

/** The best photo of the target, or null when none shows it. Sticks with `current` in a near tie. */
export function pickBest(
  photos: Photo[], view: View, target: Vector3, current: Photo | null = null,
): Photo | null {
  let best: Photo | null = null;
  let bestCost = Infinity;
  for (const photo of photos) {
    const cost = scorePhoto(photo, view, target);
    if (cost < bestCost) { best = photo; bestCost = cost; }
  }
  if (!best) return null;
  if (current && current !== best
    && bestCost > scorePhoto(current, view, target) - SWITCH_MARGIN) return current;
  return best;
}

/** Other good photos of the target, best first, each from a clearly different side. */
export function otherAngles(
  photos: Photo[], view: View, target: Vector3, shown: Photo, count: number, apart = 14,
): Photo[] {
  const side = (photo: Photo) => photo.position.clone().sub(target);
  const chosen = [shown];
  const ranked = photos
    .map((photo) => ({ photo, cost: scorePhoto(photo, view, target) }))
    .filter(({ cost }) => cost < Infinity)
    .sort((a, b) => a.cost - b.cost);
  for (const { photo } of ranked) {
    if (chosen.length > count) break;
    if (chosen.every((c) => side(c).angleTo(side(photo)) * DEG > apart)) chosen.push(photo);
  }
  return chosen.slice(1);
}
