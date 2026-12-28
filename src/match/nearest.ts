import { Vector3, type Ray } from 'three';

/**
 * The point of a cloud that a person clicked on: the nearest one along the ray that is within
 * `slope` metres of it per metre of distance. Null when there is none.
 */
export function pointUnder(ray: Ray, clouds: Float32Array[], slope: number): Vector3 | null {
  const { origin: o, direction: d } = ray;
  let best: Vector3 | null = null;
  let bestScore = Infinity;
  for (const xyz of clouds) {
    for (let i = 0; i < xyz.length; i += 3) {
      const [x, y, z] = [xyz[i]! - o.x, xyz[i + 1]! - o.y, xyz[i + 2]! - o.z];
      const along = x * d.x + y * d.y + z * d.z;
      if (along < 0.5 || along >= bestScore) continue;
      const apart = Math.sqrt(Math.max(x * x + y * y + z * z - along * along, 0));
      if (apart > slope * along) continue;
      // A point off to the side has to be clearly nearer to win.
      const score = along + apart / slope * 0.02;
      if (score < bestScore) {
        bestScore = score;
        best = new Vector3(xyz[i], xyz[i + 1], xyz[i + 2]);
      }
    }
  }
  return best;
}
