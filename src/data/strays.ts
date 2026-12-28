import type { Points } from './ply.ts';

/** How to look for strays among the points within `reach` metres of the tower. */
interface Pass {
  reach: number;
  /** Points closer than about this many metres count as joined. */
  cell: number;
  /** A joined group with fewer points than this is a stray. */
  fewest: number;
  /** A joined group that nowhere comes lower than this, in metres, hangs in the air. */
  float: number;
}

const PASSES: Pass[] = [
  { reach: Infinity, cell: 2, fewest: 600, float: 8 },
  { reach: 45, cell: 0.6, fewest: 60, float: 25 },
];

/** Marks the points to keep. Heights are above the ground. */
function pass(
  { xyz }: Points, keep: Uint8Array, [cx, cz]: [number, number], { reach, cell, fewest, float }: Pass,
): void {
  const cells = new Map<number, number>();
  const parent: number[] = [];
  const keys: number[] = [];
  const cellOf = new Int32Array(xyz.length / 3).fill(-1);
  const SIDE = 4096;                                       // cells along each side of the scene
  const at = (v: number) => Math.floor(v / cell) + SIDE / 2;
  for (let i = 0; i < cellOf.length; i++) {
    const [x, y, z] = [xyz[i * 3]!, xyz[i * 3 + 1]!, xyz[i * 3 + 2]!];
    if (!keep[i] || Math.hypot(x - cx, z - cz) > reach) continue;
    const key = (at(x) * SIDE + at(y)) * SIDE + at(z);
    let id = cells.get(key);
    if (id === undefined) {
      id = parent.length;
      cells.set(key, id);
      parent.push(id);
      keys.push(key);
    }
    cellOf[i] = id;
  }

  const root = (id: number): number => {
    while (parent[id] !== id) id = parent[id] = parent[parent[id]!]!;
    return id;
  };
  keys.forEach((key, id) => {
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const step = (dx * SIDE + dy) * SIDE + dz;
      if (step <= 0) continue;                             // the other cell looks at this one
      const other = cells.get(key + step);
      if (other !== undefined) parent[root(other)] = root(id);
    }
  });

  const size = new Int32Array(parent.length);
  const lowest = new Float32Array(parent.length).fill(Infinity);
  cellOf.forEach((id, i) => {
    if (id < 0) return;
    const group = root(id);
    size[group]!++;
    lowest[group] = Math.min(lowest[group]!, xyz[i * 3 + 1]!);
  });
  cellOf.forEach((id, i) => {
    if (id < 0) return;
    const group = root(id);
    if (size[group]! < fewest || lowest[group]! > float) keep[i] = 0;
  });
}

/** Drops small loose groups of points, and larger ones that hang in the air. */
export function removeStrays(cloud: Points, center: [number, number]): Points {
  const keep = new Uint8Array(cloud.xyz.length / 3).fill(1);
  for (const each of PASSES) pass(cloud, keep, center, each);
  const count = keep.reduce((sum, v) => sum + v, 0);
  const out: Points = { xyz: new Float32Array(count * 3), rgb: new Uint8Array(count * 3) };
  let to = 0;
  keep.forEach((kept, i) => {
    if (!kept) return;
    for (let axis = 0; axis < 3; axis++) {
      out.xyz[to * 3 + axis] = cloud.xyz[i * 3 + axis]!;
      out.rgb[to * 3 + axis] = cloud.rgb[i * 3 + axis]!;
    }
    to++;
  });
  return out;
}
