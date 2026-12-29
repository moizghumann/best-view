/**
 * The spot a person clicked on, out of the depths around it: the nearest one, or one a little
 * further away that lies closer to the click. `depths` is a square of 2 × `reach` + 1 a side, where
 * 1 means nothing. Null when they are all nothing.
 */
export function nearestAround(
  depths: Float32Array, reach: number, metres: (depth: number) => number,
): { x: number; y: number; depth: number } | null {
  const side = reach * 2 + 1;
  let best: { x: number; y: number; depth: number } | null = null;
  let bestScore = Infinity;
  depths.forEach((depth, i) => {
    if (depth >= 1) return;
    const [x, y] = [i % side - reach, Math.floor(i / side) - reach];
    const apart = Math.hypot(x, y) / reach;
    if (apart > 1) return;
    const score = metres(depth) * (1 + apart * 0.02);
    if (score < bestScore) [best, bestScore] = [{ x, y, depth }, score];
  });
  return best;
}
