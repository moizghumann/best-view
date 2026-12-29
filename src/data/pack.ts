import type { Points } from './ply.ts';

/**
 * The points as the viewer draws them. Eight bytes each: three 16-bit coordinates counted from a
 * corner of the cloud, then brightness in 8 bits and two colour differences in 4 bits each.
 *
 * A cloud is cut into tiles of about as many points each, small where points are dense. The points
 * of a tile are dealt into 16 blocks, each an even sample of the whole tile, so that drawing fewer
 * blocks thins it evenly. Inside a block, neighbours in space are neighbours in memory, which both
 * the graphics card and the compression like.
 */
export const BLOCKS = 16;
/** The blocks that travel together: the first level holds one block, the last holds twelve. */
export const LEVELS = [[0, 1], [1, 4], [4, 16]] as const;
/** Numbers per point in the arrays that hold them. */
export const STRIDE = 4;
/** Bytes per point in a file before it is deflated. */
const FILE_BYTES = 8;

export interface PackedTile {
  /** Where the tile starts in the cloud, and how many points it holds. */
  start: number;
  count: number;
  center: [number, number, number];
  radius: number;
  /** Metres between neighbouring points. */
  gap: number;
}

export interface PackedCloud {
  count: number;
  origin: [number, number, number];
  /** Metres per step of a coordinate. */
  unit: number;
  tiles: PackedTile[];
}

/** Where a block of a tile starts, counted from the start of the tile. `block` may be 16. */
export const blockStart = (count: number, block: number): number =>
  Math.floor(count / BLOCKS) * block + Math.min(count % BLOCKS, block);

/* Interleaves the bits of three coordinates, so that sorting by the result keeps neighbours close.
   The result has 48 bits, held as two halves of 24. */
const SPREAD = new Uint32Array(256);
for (let i = 0; i < 256; i++) for (let bit = 0; bit < 8; bit++) if (i >> bit & 1) SPREAD[i]! |= 1 << bit * 3;
const weave = (x: number, y: number, z: number) => SPREAD[x]! | SPREAD[y]! << 1 | SPREAD[z]! << 2;
/** The reverse, twelve bits at a time: four bits each of x, y and z. */
const X = new Uint8Array(4096);
const Y = new Uint8Array(4096);
const Z = new Uint8Array(4096);
for (let i = 0; i < 4096; i++) {
  for (let bit = 0; bit < 4; bit++) {
    X[i]! |= (i >> bit * 3 & 1) << bit;
    Y[i]! |= (i >> bit * 3 + 1 & 1) << bit;
    Z[i]! |= (i >> bit * 3 + 2 & 1) << bit;
  }
}
const HALF = 2 ** 24;

/** An even scatter between 0 and 1, the same every time. */
function scatter(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

/** Packs a colour. `chance` rounds the coarse differences up or down, so that they average out. */
export function packColor(r: number, g: number, b: number, chance: number): number {
  const light = (r + 2 * g + b) / 4;
  const step = (v: number) =>
    Math.min(Math.max(Math.floor(7.5 + Math.sign(v) * Math.sqrt(Math.abs(v) / 128) * 7.5 + chance), 0), 15);
  return Math.round(light) << 8 | step((r - b) / 2) << 4 | step((2 * g - r - b) / 4);
}

export function unpackColor(packed: number): [r: number, g: number, b: number] {
  const wide = (step: number) => { const t = (step - 7.5) / 7.5; return t * Math.abs(t) * 128; };
  const [light, warm, green] = [packed >> 8, wide(packed >> 4 & 15), wide(packed & 15)];
  return [light + warm - green, light + green, light - warm - green];
}

/** Sorts numbers of 48 bits, given as two halves, and gives the order. */
function sorted(high: Uint32Array, low: Uint32Array): Uint32Array {
  const count = high.length;
  let order = new Uint32Array(count);
  let next = new Uint32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  const digit = [
    (i: number) => low[i]! & 0xffff,
    (i: number) => low[i]! >>> 16 | (high[i]! & 0xff) << 8,
    (i: number) => high[i]! >>> 8,
  ];
  for (const of of digit) {
    const at = new Uint32Array(65537);
    for (let i = 0; i < count; i++) at[of(i) + 1]!++;
    for (let i = 0; i < 65536; i++) at[i + 1]! += at[i]!;
    for (let i = 0; i < count; i++) next[at[of(order[i]!)]!++] = order[i]!;
    [order, next] = [next, order];
  }
  return order;
}

/**
 * Cuts a cloud into tiles of at most `most` points. `finest` is the smallest step worth keeping, in
 * metres. The data holds the tiles one after another, each with its blocks in order.
 */
export function packCloud({ xyz, rgb }: Points, most: number, finest: number): { cloud: PackedCloud; data: Uint16Array } {
  const count = xyz.length / 3;
  const low: [number, number, number] = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    for (let a = 0; a < 3; a++) {
      low[a] = Math.min(low[a]!, xyz[i * 3 + a]!);
      high[a] = Math.max(high[a]!, xyz[i * 3 + a]!);
    }
  }
  const unit = Math.max(finest, ...low.map((v, a) => (high[a]! - v) / 65535));
  const step = (i: number, a: number) => Math.min(Math.round((xyz[i * 3 + a]! - low[a]!) / unit), 65535);

  const upper = new Uint32Array(count);
  const lower = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const [x, y, z] = [step(i, 0), step(i, 1), step(i, 2)];
    upper[i] = weave(x >> 8, y >> 8, z >> 8);
    lower[i] = weave(x & 255, y & 255, z & 255);
  }
  const order = sorted(upper, lower);
  const code = new Float64Array(count);
  for (let i = 0; i < count; i++) code[i] = upper[order[i]!]! * HALF + lower[order[i]!]!;

  const data = new Uint16Array(count * STRIDE);
  const tiles: PackedTile[] = [];
  const chance = scatter(42);
  const deal = Uint8Array.from({ length: BLOCKS }, (_, i) => i);

  const add = (start: number, end: number) => {
    const size = end - start;
    const ends = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const next = Array.from({ length: BLOCKS }, (_, block) => start + blockStart(size, block));
    for (let run = start; run < end; run += BLOCKS) {
      // Every run of sixteen neighbours gives one point to each block, in a different order each time.
      const length = Math.min(BLOCKS, end - run);
      for (let i = 0; i < length; i++) deal[i] = i;
      for (let i = length - 1; i > 0; i--) {
        const j = Math.floor(chance() * (i + 1));
        [deal[i], deal[j]] = [deal[j]!, deal[i]!];
      }
      for (let i = 0; i < length; i++) {
        const from = order[run + i]!;
        const to = next[deal[i]!]!++ * STRIDE;
        for (let a = 0; a < 3; a++) {
          const v = data[to + a] = step(from, a);
          ends[a] = Math.min(ends[a]!, v);
          ends[a + 3] = Math.max(ends[a + 3]!, v);
        }
        data[to + 3] = packColor(rgb[from * 3]!, rgb[from * 3 + 1]!, rgb[from * 3 + 2]!, chance());
      }
    }
    const place = (v: number, a: number) => low[a]! + v * unit;
    tiles.push({
      start, count: size,
      center: [0, 1, 2].map((a) => place((ends[a]! + ends[a + 3]!) / 2, a)) as [number, number, number],
      radius: Math.hypot(...[0, 1, 2].map((a) => (ends[a + 3]! - ends[a]!) / 2 * unit)),
      gap: gapOf(code, start, end, unit),
    });
  };
  const cut = (start: number, end: number, base: number, side: number) => {
    if (end - start <= most || side <= 1) {
      if (end > start) add(start, end);
      return;
    }
    // Eight smaller cubes. Neighbours that fit into one tile together stay together.
    const eighth = side / 8;
    let [open, from] = [start, start];
    for (let i = 1; i <= 8; i++) {
      const to = i === 8 ? end : firstFrom(code, from, end, base + eighth * i);
      if (to - open > most) {
        if (from > open) add(open, from);
        open = from;
      }
      if (to - open > most) {
        cut(from, to, base + eighth * (i - 1), eighth);
        open = to;
      }
      from = to;
    }
    if (end > open) add(open, end);
  };
  cut(0, count, 0, 2 ** 48);
  return { cloud: { count, origin: low, unit, tiles }, data };
}

/** The first place in a sorted list whose number is at least `value`. */
function firstFrom(list: Float64Array, start: number, end: number, value: number): number {
  let [from, to] = [start, end];
  while (from < to) {
    const middle = (from + to) >> 1;
    if (list[middle]! < value) from = middle + 1; else to = middle;
  }
  return from;
}

/**
 * Metres between neighbouring points, judged from how many of the small cubes they are in are
 * filled. On a surface, a filled cube stands for one of its faces.
 */
function gapOf(code: Float64Array, start: number, end: number, unit: number): number {
  for (let bit = 1; bit < 16; bit++) {
    const cube = 8 ** bit;
    let [filled, last] = [0, -1];
    for (let i = start; i < end; i++) {
      const at = Math.floor(code[i]! / cube);
      if (at !== last) filled++;
      last = at;
    }
    if ((end - start) / filled >= 4 || bit === 15) return unit * 2 ** bit / Math.sqrt((end - start) / filled);
  }
  return unit;
}

/** The points of some blocks of a tile, ready to be deflated. `data` starts at the tile. */
export function encodeBlocks(data: Uint16Array, count: number, [from, to]: readonly [number, number]): Uint8Array {
  const [first, last] = [blockStart(count, from), blockStart(count, to)];
  const size = last - first;
  const out = new Uint8Array(size * FILE_BYTES);
  for (let block = from; block < to; block++) {
    let before = 0;
    let lightBefore = 0;
    for (let i = blockStart(count, block); i < blockStart(count, block + 1); i++) {
      const [x, y, z, color] = [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!, data[i * 4 + 3]!];
      const code = weave(x >> 8, y >> 8, z >> 8) * HALF + weave(x & 255, y & 255, z & 255);
      let more = code - before;
      before = code;
      for (let byte = 0; byte < 6; byte++) {
        out[size * byte + i - first] = more % 256;
        more = Math.floor(more / 256);
      }
      out[size * 6 + i - first] = (color >> 8) - lightBefore;
      lightBefore = color >> 8;
      out[size * 7 + i - first] = color & 255;
    }
  }
  return out;
}

/** The reverse of `encodeBlocks`. Writes the points into `out`, from point `at` on. */
export function decodeBlocks(
  file: Uint8Array, count: number, [from, to]: readonly [number, number], out: Uint16Array, at = 0,
): void {
  const first = blockStart(count, from);
  const size = blockStart(count, to) - first;
  for (let block = from; block < to; block++) {
    let high = 0;
    let low = 0;
    let light = 0;
    const end = blockStart(count, block + 1) - first;
    for (let i = blockStart(count, block) - first; i < end; i++) {
      low += file[i]! | file[size + i]! << 8 | file[size * 2 + i]! << 16;
      high += (file[size * 3 + i]! | file[size * 4 + i]! << 8 | file[size * 5 + i]! << 16) + (low >>> 24);
      low &= 0xffffff;
      const [a, b, c, d] = [low & 4095, low >>> 12, high & 4095, high >>> 12];
      const to = (at + i) * STRIDE;
      out[to] = X[a]! | X[b]! << 4 | X[c]! << 8 | X[d]! << 12;
      out[to + 1] = Y[a]! | Y[b]! << 4 | Y[c]! << 8 | Y[d]! << 12;
      out[to + 2] = Z[a]! | Z[b]! << 4 | Z[c]! << 8 | Z[d]! << 12;
      light = light + file[size * 6 + i]! & 255;
      out[to + 3] = light << 8 | file[size * 7 + i]!;
    }
  }
}
