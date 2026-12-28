import type { Points } from '../data/ply.ts';

/** Metres along each side of a cell. Points in cells that touch belong to the same piece. */
const CELL = 1.2;
/** A piece with less than this share of all points is floating noise. */
const LEAST = 0.001;
/** With fewer points than this, the cells of a real surface no longer touch. */
const DENSE = 1_000_000;

/** A dense cloud without the small pieces that float loose from the rest of it. */
export function withoutStrays(cloud: Points, dense = DENSE): Points {
  const { xyz, rgb } = cloud;
  const count = xyz.length / 3;
  if (count < dense) return cloud;

  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < xyz.length; i++) {
    const axis = i % 3;
    if (xyz[i]! < low[axis]!) low[axis] = xyz[i]!;
    if (xyz[i]! > high[axis]!) high[axis] = xyz[i]!;
  }
  // One empty cell all around, so that no neighbour lies outside the grid.
  const [nx, ny, nz] = [0, 1, 2].map((a) => Math.floor((high[a]! - low[a]!) / CELL) + 3) as [number, number, number];
  if (nx * ny * nz > 2e8) return cloud;
  const cellOf = (i: number) =>
    ((Math.floor((xyz[i * 3 + 1]! - low[1]!) / CELL) + 1) * nz
      + Math.floor((xyz[i * 3 + 2]! - low[2]!) / CELL) + 1) * nx
      + Math.floor((xyz[i * 3]! - low[0]!) / CELL) + 1;

  const held = new Uint32Array(nx * ny * nz);
  for (let i = 0; i < count; i++) held[cellOf(i)]!++;

  const around: number[] = [];
  for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) for (const x of [-1, 0, 1]) around.push((y * nz + z) * nx + x);
  const seen = new Uint8Array(held.length);
  for (let start = 0; start < held.length; start++) {
    if (!held[start] || seen[start]) continue;
    const piece = [start];
    seen[start] = 1;
    let points = 0;
    for (let i = 0; i < piece.length; i++) {
      points += held[piece[i]!]!;
      for (const by of around) {
        const next = piece[i]! + by;
        if (held[next] && !seen[next]) { seen[next] = 1; piece.push(next); }
      }
    }
    if (points < count * LEAST) for (const cell of piece) held[cell] = 0;
  }

  let kept = 0;
  for (let i = 0; i < count; i++) {
    if (!held[cellOf(i)]) continue;
    for (let a = 0; a < 3; a++) {
      xyz[kept * 3 + a] = xyz[i * 3 + a]!;
      rgb[kept * 3 + a] = rgb[i * 3 + a]!;
    }
    kept++;
  }
  return { xyz: xyz.slice(0, kept * 3), rgb: rgb.slice(0, kept * 3) };
}
