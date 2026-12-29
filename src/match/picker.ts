import { MathUtils, type Quaternion, Vector3 } from 'three';
import type { Photo } from '../data/poses.ts';
import type { Spot } from './spots.ts';

/**
 * How much a photo is worth for one spot of the view. It falls to 0.6 when the photo sees the spot
 * from ANGLE degrees further round, or SCALE times (as a power of e) larger or smaller. Both were
 * set by comparing the real photos with each other: these pick the ones that show the same details.
 */
const ANGLE = 16;
const SCALE = 1.2;
/**
 * How much it counts that a photo shows all of the view. With 0, a photo from the same side that
 * cuts off half of what is on screen wins over one from a little further round that shows it whole.
 */
const WHOLE = 0.5;
/** From here to the edge of a photo, a spot counts less and less, so nothing changes with a jump. */
const EDGE = 0.9;
/** The middle of the view has to be this far inside the frame to be marked in the photo. */
const FRAME = 0.97;
/** What a photo without the middle of the view is worth. It only wins when the others are far worse. */
const NO_MIDDLE = 0.2;
/** Degrees. A photo from further round shows another side. */
const MAX_ANGLE = 75;
/** Another photo has to be this much better than the one on screen to take its place. */
export const SWITCH = 1.1;
/** How fast `rate` falls as a photo gets worse. */
const FALL = 0.7;
const DEG = 180 / Math.PI;

export interface View {
  position: Vector3;
  quaternion: Quaternion;
  /** Radians. */
  vfov: number;
  aspect: number;
}

export interface Measure {
  /** Degrees between the view and the photo, seen from the target. */
  angle: number;
  /** Where the target falls in the photo: -1 to 1, right and up. Null outside the frame. */
  inPhoto: { x: number; y: number } | null;
}

/** A photo held against a view. */
export interface Judged extends Measure {
  photo: Photo;
  /** 1 shows all of the view, from the same place. 0 shows none of it. */
  score: number;
}

/** Where a photo's camera stands, in plain numbers, because every photo is judged on every frame. */
interface Eye { x: number; y: number; z: number; right: Vector3; up: Vector3; ahead: Vector3; tan: number; wide: number }
const eyes = new WeakMap<Photo, Eye>();
function eyeOf(photo: Photo): Eye {
  let eye = eyes.get(photo);
  if (!eye) {
    const { position: { x, y, z }, quaternion, vfov, aspect } = photo;
    const tan = Math.tan(vfov / 2);
    const axis = (...to: [number, number, number]) => new Vector3(...to).applyQuaternion(quaternion);
    eye = { x, y, z, right: axis(1, 0, 0), up: axis(0, 1, 0), ahead: axis(0, 0, -1), tan, wide: tan * aspect };
    eyes.set(photo, eye);
  }
  return eye;
}

export function measure(photo: Photo, view: Pick<View, 'position'>, target: Vector3): Measure {
  const { right, up, ahead, tan, wide } = eyeOf(photo);
  const to = target.clone().sub(photo.position);
  const depth = to.dot(ahead);                             // below 0 is behind the photo's camera
  const [x, y] = [to.dot(right) / (depth * wide), to.dot(up) / (depth * tan)];
  return {
    angle: view.position.clone().sub(target).angleTo(to.negate()) * DEG,
    inPhoto: depth > 0 && Math.abs(x) <= FRAME && Math.abs(y) <= FRAME ? { x, y } : null,
  };
}

/**
 * Judges every photo by how much of what the view shows it shows too, from how near the same side
 * and at how near the same size. `spots` is what the view shows of the tower. Without any, only
 * the target counts.
 */
export function judge(photos: Photo[], view: View, target: Vector3, spots: Spot[]): Judged[] {
  const shown = spots.length ? spots : [{ at: target, weight: 1 }];
  const all = shown.reduce((sum, { weight }) => sum + weight, 0);
  const { position } = view;
  const viewTan = Math.tan(view.vfov / 2);
  // For small angles 1 - cos(a) is a² / 2, and it needs no arc cosine.
  const [byAngle, byScale] = [(DEG / ANGLE) ** 2, 1 / (2 * SCALE ** 2)];
  const seen = shown.map(({ at, weight }) => {
    const [x, y, z] = [at.x - position.x, at.y - position.y, at.z - position.z];
    const away = Math.hypot(x, y, z);
    return { x: at.x, y: at.y, z: at.z, toX: x / away, toY: y / away, toZ: z / away, size: away * viewTan, share: weight / all };
  });
  return photos.map((photo) => {
    const { x: eyeX, y: eyeY, z: eyeZ, right, up, ahead, tan, wide } = eyeOf(photo);
    let score = 0;
    let covered = 0;
    for (const spot of seen) {
      const [x, y, z] = [spot.x - eyeX, spot.y - eyeY, spot.z - eyeZ];
      const depth = x * ahead.x + y * ahead.y + z * ahead.z;
      if (depth <= 0) continue;
      const out = Math.max(
        Math.abs(x * right.x + y * right.y + z * right.z) / (depth * wide),
        Math.abs(x * up.x + y * up.y + z * up.z) / (depth * tan));
      if (out >= 1) continue;
      const away = Math.sqrt(x * x + y * y + z * z);
      const turned = 1 - (x * spot.toX + y * spot.toY + z * spot.toZ) / away;
      const scale = Math.log(away * tan / spot.size);
      const share = spot.share * (1 - MathUtils.smoothstep(out, EDGE, 1));
      covered += share;
      score += share * Math.exp(-turned * byAngle - scale * scale * byScale);
    }
    score *= covered ** WHOLE;
    const measured = measure(photo, view, target);
    return { photo, ...measured, score: measured.inPhoto ? score : score * NO_MIDDLE };
  });
}

/** The best photo of what the view shows, or null when none shows it. Sticks with `current` in a near tie. */
export function pickBest(judged: Judged[], current: Photo | null = null): Photo | null {
  let best: Judged | null = null;
  let now = 0;
  for (const each of judged) {
    if (each.angle > MAX_ANGLE || !each.score) continue;
    if (each.photo === current) now = each.score;
    if (!best || each.score > best.score) best = each;
  }
  return best && (best.score <= now * SWITCH ? current : best.photo);
}

/** How each photo compares with the best one: 1 for the best itself, 0 when a photo shows nothing of the view. */
export function rate(judged: Judged[]): number[] {
  const scores = judged.map(({ score, angle }) => (angle > MAX_ANGLE ? 0 : score));
  const best = Math.max(...scores);
  return scores.map((score) => (best ? (score / best) ** FALL : 0));
}

/**
 * Other good photos of the target, best first, each from a clearly different side. When there are
 * too few of those, photos from further round fill up the count, and then ones that differ less.
 */
export function otherAngles(judged: Judged[], target: Vector3, shown: Photo | null, count: number, apart = 14): Photo[] {
  const side = (photo: Photo) => photo.position.clone().sub(target);
  const ranked = judged.filter(({ score }) => score).sort((a, b) => b.score - a.score);
  const chosen: Photo[] = [];
  const add = (most: number, gap: number) => {
    for (const { photo, angle } of ranked) {
      if (chosen.length >= count) return;
      if (angle > most) continue;
      const taken = shown ? [shown, ...chosen] : chosen;
      if (taken.every((c) => side(c).angleTo(side(photo)) * DEG > gap)) chosen.push(photo);
    }
  };
  if (shown) add(MAX_ANGLE, apart);
  add(180, apart);
  add(180, apart / 3);
  return chosen;
}
