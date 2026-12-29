import type { Points } from './ply.ts';

/** Metres from the centre line that hold the whole tower, antennas included. */
export const TOWER_REACH = 7;
/** Metres above the ground. Below this it is fences, cabins and gravel, not tower. */
export const TOWER_FOOT = 2;
/** Metres from the centre line that hold the yard, its fence and the cabins. */
const BASE_REACH = 15;

const percentile = (sorted: number[], share: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!;

/**
 * The ground's height and the tower's top, from points in world axes. The lowest and highest few
 * points are ignored, because reconstructions leave strays floating above and below.
 */
export function groundAndTop({ xyz }: Points, [cx, cz]: [number, number]): { ground: number; top: number } {
  const heights: number[] = [];
  for (let i = 0; i < xyz.length; i += 3) {
    if (Math.hypot(xyz[i]! - cx, xyz[i + 2]! - cz) < TOWER_REACH) heights.push(xyz[i + 1]!);
  }
  if (heights.length < 1000) throw new Error('there are hardly any points where the tower should be');
  heights.sort((a, b) => a - b);
  return { ground: percentile(heights, 0.01), top: percentile(heights, 0.9995) };
}

/** Copies the chosen points, by number. */
export function pick({ xyz, rgb }: Points, chosen: number[]): Points {
  const out: Points = { xyz: new Float32Array(chosen.length * 3), rgb: new Uint8Array(chosen.length * 3) };
  for (let to = 0; to < chosen.length; to++) {
    for (let axis = 0; axis < 3; axis++) {
      out.xyz[to * 3 + axis] = xyz[chosen[to]! * 3 + axis]!;
      out.rgb[to * 3 + axis] = rgb[chosen[to]! * 3 + axis]!;
    }
  }
  return out;
}

/** The points at least `from` and less than `to` metres from the centre line. */
export function ring(cloud: Points, [cx, cz]: [number, number], from: number, to: number): Points {
  const chosen: number[] = [];
  for (let i = 0; i < cloud.xyz.length / 3; i++) {
    const away = Math.hypot(cloud.xyz[i * 3]! - cx, cloud.xyz[i * 3 + 2]! - cz);
    if (away >= from && away < to) chosen.push(i);
  }
  return pick(cloud, chosen);
}

export function join(clouds: Points[]): Points {
  const total = clouds.reduce((sum, { xyz }) => sum + xyz.length, 0);
  const out: Points = { xyz: new Float32Array(total), rgb: new Uint8Array(total) };
  let at = 0;
  for (const { xyz, rgb } of clouds) {
    out.xyz.set(xyz, at);
    out.rgb.set(rgb, at);
    at += xyz.length;
  }
  return out;
}

/** Mixes the order, the same way every time. Any first part is then an even sample. */
function shuffle(chosen: number[]): number[] {
  let seed = 42;
  for (let i = chosen.length - 1; i > 0; i--) {
    seed = (seed * 16807) % 2147483647;
    const j = seed % (i + 1);
    [chosen[i], chosen[j]] = [chosen[j]!, chosen[i]!];
  }
  return chosen;
}

/** Metres along each side of the cubes in which `thin` counts points. */
const CUBE = 0.75;

/**
 * Leaves at most `limit` of the chosen points by taking from where they are densest. Far things
 * have few points and keep them all.
 */
function thin({ xyz }: Points, chosen: number[], limit: number): number[] {
  if (chosen.length <= limit) return chosen;
  const ids = new Map<number, number>();
  const counts: number[] = [];
  const cube = (v: number) => Math.floor(v / CUBE) + 4096;
  const cubeOf = Int32Array.from(chosen, (i) => {
    const key = (cube(xyz[i * 3]!) * 8192 + cube(xyz[i * 3 + 1]!)) * 8192 + cube(xyz[i * 3 + 2]!);
    let id = ids.get(key);
    if (id === undefined) ids.set(key, id = counts.push(0) - 1);
    counts[id]!++;
    return id;
  });
  let [most, tooMany] = [0, limit + 1];                    // points to leave in the fullest cubes
  while (tooMany - most > 1) {
    const middle = Math.floor((most + tooMany) / 2);
    const left = counts.reduce((sum, count) => sum + Math.min(count, middle), 0);
    if (left <= limit) most = middle; else tooMany = middle;
  }
  const taken = new Int32Array(counts.length);
  return chosen.filter((_, at) => taken[cubeOf[at]!]!++ < most);
}

/**
 * Splits a cloud, already level with the ground, into the tower and everything around it, each in
 * random order. The tower keeps up to `limits.tower` points and the rest `limits.surroundings`.
 * A quarter of those are for the ground right under the tower.
 */
export function splitCloud(
  cloud: Points, [cx, cz]: [number, number], limits: { tower: number; surroundings: number },
): { tower: Points; surroundings: Points } {
  const tower: number[] = [];
  const base: number[] = [];
  const beyond: number[] = [];
  for (let i = 0; i < cloud.xyz.length / 3; i++) {
    const away = Math.hypot(cloud.xyz[i * 3]! - cx, cloud.xyz[i * 3 + 2]! - cz);
    if (away < TOWER_REACH && cloud.xyz[i * 3 + 1]! > TOWER_FOOT) tower.push(i);
    else (away < BASE_REACH ? base : beyond).push(i);
  }
  const under = thin(cloud, shuffle(base), Math.round(limits.surroundings / 4));
  const rest = thin(cloud, shuffle(beyond), limits.surroundings - under.length);
  return {
    tower: pick(cloud, thin(cloud, shuffle(tower), limits.tower)),
    surroundings: pick(cloud, shuffle(under.concat(rest))),
  };
}
