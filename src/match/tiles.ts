import { Sphere, Vector3 } from 'three';
import type { Points } from '../data/ply.ts';

/** A run of points that lie close together. */
export interface Tile { start: number; count: number; sphere: Sphere }

/** More tiles than any cloud reaches in one direction. */
const SPAN = 10_000;

/** Sorts a cloud into cubes with sides of `size` metres. Points keep their order inside a cube. */
export function cutIntoTiles({ xyz, rgb }: Points, size: number): Points & { tiles: Tile[] } {
  const count = xyz.length / 3;
  const numbers = new Map<number, number>();
  const tileOf = new Uint32Array(count);
  const tiles: Tile[] = [];
  for (let i = 0; i < count; i++) {
    const x = Math.floor(xyz[i * 3]! / size);
    const y = Math.floor(xyz[i * 3 + 1]! / size);
    const z = Math.floor(xyz[i * 3 + 2]! / size);
    const key = ((x + SPAN) * 2 * SPAN + y + SPAN) * 2 * SPAN + z + SPAN;
    let tile = numbers.get(key);
    if (tile === undefined) {
      tile = tiles.length;
      numbers.set(key, tile);
      const middle = new Vector3(x + 0.5, y + 0.5, z + 0.5).multiplyScalar(size);
      tiles.push({ start: 0, count: 0, sphere: new Sphere(middle, size * Math.sqrt(3) / 2) });
    }
    tileOf[i] = tile;
    tiles[tile]!.count++;
  }
  const next = new Uint32Array(tiles.length);
  let start = 0;
  tiles.forEach((tile, i) => {
    tile.start = next[i] = start;
    start += tile.count;
  });
  const sorted = { xyz: new Float32Array(xyz.length), rgb: new Uint8Array(rgb.length), tiles };
  for (let i = 0; i < count; i++) {
    const to = next[tileOf[i]!]!++;
    for (let axis = 0; axis < 3; axis++) {
      sorted.xyz[to * 3 + axis] = xyz[i * 3 + axis]!;
      sorted.rgb[to * 3 + axis] = rgb[i * 3 + axis]!;
    }
  }
  return sorted;
}
