import { Object3D, Ray, Raycaster, Vector3 } from 'three';

const raycaster = new Raycaster();
/** Metres. A reconstructed tower is loose points, so passing this close to one counts as a hit. */
raycaster.params.Points.threshold = 0.2;

/**
 * The point on the tower that a view is looking at. When the middle of the view misses the tower,
 * it is the point along the view closest to the tower's centre line. Null when looking away.
 */
export function findTarget(
  from: Vector3, direction: Vector3, solids: Object3D[], center: Vector3, height: number,
): Vector3 | null {
  raycaster.set(from, direction);
  const hit = raycaster.intersectObjects(solids, false)[0];
  if (hit) return hit.point;

  const onRay = new Vector3();
  new Ray(from, direction).distanceSqToSegment(
    center, center.clone().setY(center.y + height), onRay);
  return onRay.distanceTo(from) > 0.01 ? onRay : null;
}
