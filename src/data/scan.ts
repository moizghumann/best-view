import { Vector3 } from 'three';
import { Solid, type SolidFile } from '../match/solid.ts';
import { withoutStrays } from '../match/strays.ts';
import { blockStart, LEVELS, packCloud, STRIDE, type PackedCloud } from './pack.ts';
import type { Points } from './ply.ts';

export interface Clouds { tower: Points; surroundings: Points }
export const PARTS = ['tower', 'surroundings'] as const;
export type Part = typeof PARTS[number];

/** What scripts/pack.ts writes as index.json. Beside it, base.bin holds the first level of every tile. */
export interface ScanFile {
  version: 1;
  clouds: Record<Part, PackedCloud>;
  /** Metres from the tower at which the land starts to darken, and at which it is gone. */
  fade: [number, number];
  solid: SolidFile;
}

/** Everything reconstructed, with its first level at hand and the rest to be asked for. */
export interface Scan {
  clouds: Record<Part, PackedCloud>;
  fade: [number, number];
  solid: Solid;
  /** The first level of every tile, one tile after another. */
  first: Record<Part, Uint16Array>;
  /** The points of one level of a tile. */
  load(part: Part, tile: number, level: number): Promise<Uint16Array>;
}

/** Points in a tile, at most, and the smallest step kept, in metres. */
const MOST = 60_000;
const FINEST: Record<Part, number> = { tower: 0.0015, surroundings: 0.004 };

/** The name of the file that holds a level of a tile. */
export const levelFile = (part: Part, tile: number, level: number) => `${part}-${tile}-${level}.bin`;

export function solidOf({ tower, surroundings }: Clouds, center: Vector3): Solid {
  // A cell with fewer points than this is a stray. The denser the cloud, the more points a stray has.
  const least = (cloud: Points, share: number) => Math.max(Math.round(cloud.xyz.length / 3 / share), 1);
  return Solid.of([
    { xyz: tower.xyz, cell: 1, least: least(tower, 670_000) },
    { xyz: surroundings.xyz, cell: 1.5, least: least(surroundings, 1_650_000) },
  ], tower.xyz, center);
}

/** Where the land should start to darken and where it should be gone, so that it has no torn edge. */
function edgeOf(xyz: Float32Array, center: Vector3): [start: number, end: number] {
  const away: number[] = [];
  for (let i = 0; i < xyz.length; i += 3 * 97) away.push(Math.hypot(xyz[i]! - center.x, xyz[i + 2]! - center.z));
  away.sort((a, b) => a - b);
  const at = (share: number) => away[Math.floor((away.length - 1) * share)] ?? 100;
  return [at(0.78), at(0.995) + 1];
}

export interface PackedScan {
  clouds: Record<Part, PackedCloud>;
  data: Record<Part, Uint16Array>;
  fade: [number, number];
  solid: Solid;
}

export function packScan(clouds: Clouds, center: Vector3): PackedScan {
  const clean = { tower: withoutStrays(clouds.tower), surroundings: withoutStrays(clouds.surroundings) };
  const tower = packCloud(clean.tower, MOST, FINEST.tower);
  const surroundings = packCloud(clean.surroundings, MOST, FINEST.surroundings);
  return {
    clouds: { tower: tower.cloud, surroundings: surroundings.cloud },
    data: { tower: tower.data, surroundings: surroundings.data },
    fade: edgeOf(clean.surroundings.xyz, center),
    solid: solidOf(clean, center),
  };
}

/** The points a level of a tile holds. */
export const levelOf = (data: Uint16Array, { start, count }: { start: number; count: number }, level: number) => {
  const [from, to] = LEVELS[level]!;
  return data.subarray((start + blockStart(count, from)) * STRIDE, (start + blockStart(count, to)) * STRIDE);
};

/** How many points the first level of a cloud holds. */
export const firstCount = (cloud: PackedCloud) =>
  cloud.tiles.reduce((sum, { count }) => sum + blockStart(count, LEVELS[0][1]), 0);

/** A scan that is all in memory, for clouds that were never packed into files. */
export function scanInMemory({ clouds, data, fade, solid }: PackedScan): Scan {
  const first = (part: Part) => {
    const all = new Uint16Array(firstCount(clouds[part]) * STRIDE);
    let at = 0;
    for (const tile of clouds[part].tiles) {
      const level = levelOf(data[part], tile, 0);
      all.set(level, at);
      at += level.length;
    }
    return all;
  };
  return {
    clouds, fade, solid,
    first: { tower: first('tower'), surroundings: first('surroundings') },
    load: async (part, tile, level) => levelOf(data[part], clouds[part].tiles[tile]!, level),
  };
}
