import { Vector3 } from 'three';
import type { Photo } from '../data/poses.ts';
import { findTarget } from '../match/target.ts';

/** The vertical field of view, in radians, at which a whole photo fits in the window. */
export function fittedFov(vfov: number, photoAspect: number, windowAspect: number): number {
  return 2 * Math.atan(Math.tan(vfov / 2) * Math.max(1, photoAspect / windowAspect));
}

/** The point on the photo's centre line nearest the tower: what to orbit around from there. */
export function aimPoint(photo: Photo, center: Vector3, height: number): Vector3 {
  const forward = new Vector3(0, 0, -1).applyQuaternion(photo.quaternion);
  return findTarget(photo.position, forward, null, center, height)
    ?? photo.position.clone().addScaledVector(forward, 10);
}

/** A path from one point to another that swings round the tower. `t` runs from 0 to 1. */
export function flightPath(from: Vector3, to: Vector3, center: Vector3): (t: number) => Vector3 {
  const polar = (p: Vector3) => ({
    radius: Math.hypot(p.x - center.x, p.z - center.z),
    angle: Math.atan2(p.z - center.z, p.x - center.x),
  });
  const [a, b] = [polar(from), polar(to)];
  const turn = Math.atan2(Math.sin(b.angle - a.angle), Math.cos(b.angle - a.angle));
  return (t) => {
    const radius = a.radius + (b.radius - a.radius) * t;
    const angle = a.angle + turn * t;
    return new Vector3(
      center.x + radius * Math.cos(angle),
      from.y + (to.y - from.y) * t,
      center.z + radius * Math.sin(angle));
  };
}

/** How wide to draw each photo in the capture layer, in metres, from how tightly they were taken. */
export function cardWidth(photos: Photo[]): number {
  const gaps = photos.map((p) =>
    Math.min(...photos.filter((q) => q !== p).map((q) => q.position.distanceTo(p.position))))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const tight = gaps[Math.floor(gaps.length / 4)] ?? 2;
  return Math.min(Math.max(tight * 0.55, 0.4), 2);
}
