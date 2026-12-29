import { Vector3 } from 'three';

export interface SolidPart {
  /** Three numbers per point, in world axes. */
  xyz: Float32Array;
  /** Metres along each side of a cell. */
  cell: number;
  /** A cell with fewer points than this is a stray, not a surface. */
  least: number;
}

/** Points above or below this many metres are strays that would only make the grid larger. */
const LOWEST = -40;
const HIGHEST = 140;
const MIDDLE = 0.5;
/** Metres from the centre line. The mounts for the antennas end before this. */
const TOWER_REACH = 7;
/** The outline is judged from every so many points, and leaves out the few that stick out furthest. */
const OUTLINE_STEP = 7;
const MOST = 0.8;

/** A grid as it is written to a file. The cells follow in a list of their own, a bit for each. */
export interface GridFile { low: [number, number, number]; size: [number, number, number]; cell: number }
export interface SolidFile { grids: GridFile[]; reach: number[]; center: [number, number, number] }

/** A grid of cells that knows which ones hold points, so a ray can be stopped by a point cloud. */
class Grid {
  private readonly low: Vector3;
  private readonly size: [number, number, number];
  /** 1 for each cell that stops a ray. */
  private readonly full: Uint8Array;
  private readonly cell: number;

  constructor({ low, size, cell }: GridFile, full: Uint8Array) {
    this.low = new Vector3(...low);
    this.size = size;
    this.cell = cell;
    this.full = full;
  }

  static of({ xyz, cell, least }: SolidPart): Grid {
    const low = new Vector3(Infinity, Infinity, Infinity);
    const high = new Vector3(-Infinity, -Infinity, -Infinity);
    const point = new Vector3();
    for (let i = 0; i < xyz.length; i += 3) {
      if (xyz[i + 1]! < LOWEST || xyz[i + 1]! > HIGHEST) continue;
      point.fromArray(xyz, i);
      low.min(point);
      high.max(point);
    }
    const cells = (axis: 'x' | 'y' | 'z') => Math.max(Math.floor((high[axis] - low[axis]) / cell) + 1, 0) || 0;
    const size: [number, number, number] = [cells('x'), cells('y'), cells('z')];
    const counts = new Uint8Array(size[0] * size[1] * size[2]);
    const grid = new Grid({ low: low.toArray(), size, cell }, counts);
    for (let i = 0; i < xyz.length; i += 3) {
      if (xyz[i + 1]! < LOWEST || xyz[i + 1]! > HIGHEST) continue;
      const at = grid.index(
        Math.floor((xyz[i]! - low.x) / cell),
        Math.floor((xyz[i + 1]! - low.y) / cell),
        Math.floor((xyz[i + 2]! - low.z) / cell));
      if (counts[at]! < 255) counts[at]!++;
    }
    for (let i = 0; i < counts.length; i++) counts[i] = counts[i]! >= least ? 1 : 0;
    return grid;
  }

  /** The grid for a file, and its cells as bits. */
  pack(): [GridFile, Uint8Array] {
    const bits = new Uint8Array(Math.ceil(this.full.length / 8));
    this.full.forEach((full, i) => { bits[i >> 3]! |= full << (i & 7); });
    return [{ low: this.low.toArray(), size: this.size, cell: this.cell }, bits];
  }

  /** The middle of every full cell. */
  middles(): Vector3[] {
    const { low, cell, size: [nx, ny, nz] } = this;
    const all: Vector3[] = [];
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      if (this.full[this.index(x, y, z)]) all.push(new Vector3(x + 0.5, y + 0.5, z + 0.5).multiplyScalar(cell).add(low));
    }
    return all;
  }

  private index(x: number, y: number, z: number) {
    return (y * this.size[2] + z) * this.size[0] + x;
  }

  /** How far along the ray the first full cell is, or Infinity. Walks cell by cell. */
  cast(from: Vector3, direction: Vector3, start: number): number {
    const { cell, low, size } = this;
    const origin = [(from.x - low.x) / cell, (from.y - low.y) / cell, (from.z - low.z) / cell] as const;
    const step = [direction.x / cell, direction.y / cell, direction.z / cell] as const;
    let enter = start;
    let leave = Infinity;
    for (let a = 0; a < 3; a++) {
      if (step[a] === 0) {
        if (origin[a]! < 0 || origin[a]! >= size[a]!) return Infinity;
        continue;
      }
      const t0 = -origin[a]! / step[a]!;
      const t1 = (size[a]! - origin[a]!) / step[a]!;
      enter = Math.max(enter, Math.min(t0, t1));
      leave = Math.min(leave, Math.max(t0, t1));
    }
    if (enter >= leave) return Infinity;

    const at = [0, 0, 0];
    const next = [Infinity, Infinity, Infinity];
    const delta = [Infinity, Infinity, Infinity];
    for (let a = 0; a < 3; a++) {
      const p = origin[a]! + step[a]! * (enter + 1e-6);
      at[a] = Math.min(Math.max(Math.floor(p), 0), size[a]! - 1);
      if (step[a] === 0) continue;
      delta[a] = Math.abs(1 / step[a]!);
      next[a] = ((step[a]! > 0 ? at[a]! + 1 : at[a]!) - origin[a]!) / step[a]!;
    }
    let t = enter;
    while (t < leave) {
      const a = next[0]! < next[1]! ? (next[0]! < next[2]! ? 0 : 2) : (next[1]! < next[2]! ? 1 : 2);
      if (this.full[this.index(at[0]!, at[1]!, at[2]!)]) {
        return t + (Math.min(next[a]!, leave) - t) * MIDDLE;
      }
      t = next[a]!;
      next[a]! += delta[a]!;
      at[a]! += Math.sign(step[a]!);
      if (at[a]! < 0 || at[a]! >= size[a]!) return Infinity;
    }
    return Infinity;
  }
}

/** The outline of the tower: how far it reaches from its centre line, metre by metre up. */
class Outline {
  readonly reach: number[];
  readonly center: Vector3;

  constructor(reach: number[], center: Vector3) {
    this.reach = reach;
    this.center = center;
  }

  static of(xyz: Float32Array, center: Vector3): Outline {
    const layers: number[][] = [];
    for (let i = 0; i < xyz.length; i += 3 * OUTLINE_STEP) {
      const layer = Math.floor(xyz[i + 1]! - center.y);
      if (layer < 0 || layer > HIGHEST) continue;
      (layers[layer] ??= []).push(Math.hypot(xyz[i]! - center.x, xyz[i + 2]! - center.z));
    }
    return new Outline(Array.from(layers, (layer = []) => {
      const sorted = layer.sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length * MOST)] ?? 0;
    }), center);
  }

  holds(point: Vector3): boolean {
    const reach = this.reach[Math.floor(point.y - this.center.y)] ?? 0;
    return Math.hypot(point.x - this.center.x, point.z - this.center.z) < reach;
  }
}

/**
 * What a view can aim at. The cells are wider than the gaps in the lattice, so the target stays on
 * the tower when the middle of the view passes between two struts.
 */
export class Solid {
  private readonly grids: Grid[];
  private readonly outline: Outline;

  private constructor(grids: Grid[], outline: Outline) {
    this.grids = grids;
    this.outline = outline;
  }

  static of(parts: SolidPart[], tower: Float32Array, center: Vector3): Solid {
    return new Solid(parts.map((part) => Grid.of(part)), Outline.of(tower, center));
  }

  /** For a file: a description, and the cells of all the grids as bits. */
  pack(): { file: SolidFile; bits: Uint8Array } {
    const packed = this.grids.map((grid) => grid.pack());
    const bits = new Uint8Array(packed.reduce((sum, [, more]) => sum + more.length, 0));
    let at = 0;
    for (const [, more] of packed) { bits.set(more, at); at += more.length; }
    const { reach, center } = this.outline;
    return { file: { grids: packed.map(([grid]) => grid), reach, center: center.toArray() }, bits };
  }

  static unpack({ grids, reach, center }: SolidFile, bits: Uint8Array): Solid {
    let at = 0;
    return new Solid(grids.map((grid) => {
      const full = new Uint8Array(grid.size[0] * grid.size[1] * grid.size[2]);
      for (let i = 0; i < full.length; i++) full[i] = bits[at + (i >> 3)]! >> (i & 7) & 1;
      at += Math.ceil(full.length / 8);
      return new Grid(grid, full);
    }), new Outline(reach, new Vector3(...center)));
  }

  /** Whether a point is inside the tower, in a gap between its struts too. */
  inTower(point: Vector3): boolean { return this.outline.holds(point); }

  /** Places spread evenly over the tower, one for each cell of it, `lowest` metres up and higher. */
  towerCells(lowest: number): Vector3[] {
    const { center } = this.outline;
    return this.grids[0]!.middles().filter((at) =>
      at.y - center.y > lowest && Math.hypot(at.x - center.x, at.z - center.z) < TOWER_REACH);
  }

  /** The first thing a ray meets, or null. `start` skips the first metres. */
  cast(from: Vector3, direction: Vector3, start = 0): Vector3 | null {
    const distance = Math.min(...this.grids.map((grid) => grid.cast(from, direction, start)));
    return Number.isFinite(distance) ? from.clone().addScaledVector(direction, distance) : null;
  }
}
