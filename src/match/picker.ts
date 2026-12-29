import { Vector3 } from 'three';
import type { Photo } from '../data/poses.ts';

export const WEIGHTS = { angle: 1 / 20, scale: 1, center: 0.5 };
export const SWITCH_MARGIN = 0.25;
const MAX_ANGLE = 60;   // degrees
/** Added to the score of a photo that something stands in front of. The lattice is see-through, so it can still win. */
const HIDDEN = 1;
const FRAME = 0.9;      // the target must be inside 90% of the frame
/** How fast `rate` falls as a score gets worse. */
const FALL = 0.75;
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
export function scorePhoto(photo: Photo, view: View, target: Vector3, maxAngle = MAX_ANGLE): number {
  const { angle, scale, inPhoto } = measure(photo, view, target);
  if (!inPhoto || angle > maxAngle) return Infinity;
  return angle * WEIGHTS.angle + scale * WEIGHTS.scale
    + Math.hypot(inPhoto.x, inPhoto.y) * WEIGHTS.center;
}

/** Whether something stands between where a photo was taken and the target. */
export type Hides = (photo: Photo, target: Vector3) => boolean;
const NOTHING_HIDES: Hides = () => false;

/** The best photo of the target, or null when none shows it. Sticks with `current` in a near tie. */
export function pickBest(
  photos: Photo[], view: View, target: Vector3, current: Photo | null = null, hides: Hides = NOTHING_HIDES,
): Photo | null {
  const costOf = (photo: Photo) => {
    const cost = scorePhoto(photo, view, target);
    return cost < Infinity && hides(photo, target) ? cost + HIDDEN : cost;
  };
  let best: Photo | null = null;
  let bestCost = Infinity;
  for (const photo of photos) {
    const cost = costOf(photo);
    if (cost < bestCost) { best = photo; bestCost = cost; }
  }
  if (!best) return null;
  if (current && current !== best
    && bestCost > costOf(current) - SWITCH_MARGIN) return current;
  return best;
}

/** How each photo compares with the best one: 1 for the best itself, 0 when a photo cannot be used. */
export function rate(photos: Photo[], view: View, target: Vector3, hides: Hides = NOTHING_HIDES): number[] {
  const scores = photos.map((photo) => {
    const score = scorePhoto(photo, view, target);
    return score < Infinity && hides(photo, target) ? score + HIDDEN : score;
  });
  const best = Math.min(...scores);
  return scores.map((score) => (score < Infinity ? Math.exp((best - score) * FALL) : 0));
}

/**
 * Other good photos of the target, best first, each from a clearly different side. When there are
 * too few of those, photos from further round fill up the count, and then ones that differ less.
 */
export function otherAngles(
  photos: Photo[], view: View, target: Vector3, shown: Photo | null, count: number, apart = 14,
): Photo[] {
  const side = (photo: Photo) => photo.position.clone().sub(target);
  const chosen: Photo[] = [];
  const add = (most: number, gap: number) => {
    const ranked = photos
      .map((photo) => ({ photo, cost: scorePhoto(photo, view, target, most) }))
      .filter(({ cost }) => cost < Infinity)
      .sort((a, b) => a.cost - b.cost);
    for (const { photo } of ranked) {
      if (chosen.length >= count) return;
      const taken = shown ? [shown, ...chosen] : chosen;
      if (taken.every((c) => side(c).angleTo(side(photo)) * DEG > gap)) chosen.push(photo);
    }
  };
  if (shown) add(MAX_ANGLE, apart);
  add(180, apart);
  add(180, apart / 3);
  return chosen;
}
