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
/** Metres. Nothing real is this close to a drone, and anything this close to a target is part of it. */
const AT_THE_LENS = 2;
const SAME_THING = 5;
/** The outline is judged from every so many points, and leaves out the few that stick out furthest. */
const OUTLINE_STEP = 7;
const MOST = 0.8;

/** A grid of cells that knows which ones hold points, so a ray can be stopped by a point cloud. */
class Grid {
  private readonly low = new Vector3(Infinity, Infinity, Infinity);
  private readonly size: [number, number, number];
  private readonly counts: Uint8Array;
  private readonly cell: number;
  private readonly least: number;

  constructor({ xyz, cell, least }: SolidPart) {
    this.cell = cell;
    this.least = least;
    const { low } = this;
    const high = new Vector3(-Infinity, -Infinity, -Infinity);
    const point = new Vector3();
    for (let i = 0; i < xyz.length; i += 3) {
      if (xyz[i + 1]! < LOWEST || xyz[i + 1]! > HIGHEST) continue;
      point.fromArray(xyz, i);
      low.min(point);
      high.max(point);
    }
    const cells = (axis: 'x' | 'y' | 'z') => Math.max(Math.floor((high[axis] - low[axis]) / cell) + 1, 0) || 0;
    this.size = [cells('x'), cells('y'), cells('z')];
    const [nx, ny, nz] = this.size;
    this.counts = new Uint8Array(nx * ny * nz);
    for (let i = 0; i < xyz.length; i += 3) {
      if (xyz[i + 1]! < LOWEST || xyz[i + 1]! > HIGHEST) continue;
      const at = this.index(
        Math.floor((xyz[i]! - low.x) / cell),
        Math.floor((xyz[i + 1]! - low.y) / cell),
        Math.floor((xyz[i + 2]! - low.z) / cell));
      if (this.counts[at]! < 255) this.counts[at]!++;
    }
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
      if (this.counts[this.index(at[0]!, at[1]!, at[2]!)]! >= this.least) {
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
  private readonly reach: number[] = [];
  private readonly center: Vector3;

  constructor(xyz: Float32Array, center: Vector3) {
    this.center = center;
    const layers: number[][] = [];
    for (let i = 0; i < xyz.length; i += 3 * OUTLINE_STEP) {
      const layer = Math.floor(xyz[i + 1]! - center.y);
      if (layer < 0 || layer > HIGHEST) continue;
      (layers[layer] ??= []).push(Math.hypot(xyz[i]! - center.x, xyz[i + 2]! - center.z));
    }
    for (let i = 0; i < layers.length; i++) {
      const sorted = (layers[i] ?? []).sort((a, b) => a - b);
      this.reach[i] = sorted[Math.floor(sorted.length * MOST)] ?? 0;
    }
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

  constructor(parts: SolidPart[], tower: Float32Array, center: Vector3) {
    this.grids = parts.map((part) => new Grid(part));
    this.outline = new Outline(tower, center);
  }

  /** Whether a point is inside the tower, in a gap between its struts too. */
  inTower(point: Vector3): boolean { return this.outline.holds(point); }

  /** Whether something stands well in front of `to`, seen from `from`. */
  hides(from: Vector3, to: Vector3): boolean {
    const direction = to.clone().sub(from);
    const distance = direction.length();
    const hit = this.cast(from, direction.divideScalar(distance), AT_THE_LENS);
    return hit !== null && hit.distanceTo(from) < distance - SAME_THING;
  }

  /** The first thing a ray meets, or null. `start` skips the first metres. */
  cast(from: Vector3, direction: Vector3, start = 0): Vector3 | null {
    const distance = Math.min(...this.grids.map((grid) => grid.cast(from, direction, start)));
    return Number.isFinite(distance) ? from.clone().addScaledVector(direction, distance) : null;
  }
}
