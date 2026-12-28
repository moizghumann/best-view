/**
 * The simple stand-in tower, as plain numbers: a tapered lattice with three antenna levels.
 * The 3D scene and the placeholder photos are both drawn from this, so they always agree.
 * Coordinates are relative to the tower's base. Yaw is in degrees, clockwise from north.
 */
export type Point = [x: number, y: number, z: number];

export interface Member { a: Point; b: Point; radius: number; color: string }
export interface Box { center: Point; size: Point; yaw: number; color: string }
export interface Dish { center: Point; radius: number; yaw: number; color: string }
export interface TowerShape {
  members: Member[];
  boxes: Box[];
  dishes: Dish[];
  /** Half the lattice's width at each height, from the ground up. */
  outline: { y: number; halfWidth: number }[];
}

const ORANGE = '#d8481f';
const WHITE = '#f1f3f2';
const STEEL = '#8b959b';
const PANEL = '#e4e8ea';

const BAYS = 14;
const ANTENNA_LEVELS = [0.94, 0.72, 0.5];
const SECTORS = [30, 150, 270];

/** The horizontal direction a yaw points in, as [x, z]. */
const heading = (yaw: number): [number, number] => {
  const a = (yaw * Math.PI) / 180;
  return [Math.sin(a), -Math.cos(a)];
};

export function towerShape(height: number): TowerShape {
  const halfWidth = (y: number) => {
    const t = Math.min(y / height / 0.8, 1);
    return height * (0.075 * (1 - t) + 0.017 * t);
  };
  const lattice = height * 0.98;
  const members: Member[] = [];
  const add = (a: Point, b: Point, radius: number, color: string) =>
    members.push({ a, b, radius, color });

  const corner = (i: number, y: number): Point => {
    const w = halfWidth(y);
    return [i === 0 || i === 3 ? -w : w, y, i < 2 ? -w : w];
  };

  const levels = Array.from({ length: BAYS + 1 }, (_, i) => (lattice * i) / BAYS);
  for (let bay = 0; bay < BAYS; bay++) {
    const [y0, y1] = [levels[bay]!, levels[bay + 1]!];
    const color = Math.floor(bay / 2) % 2 === 0 ? ORANGE : WHITE;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      add(corner(i, y0), corner(i, y1), 0.1, color);
      add(corner(i, y0), corner(j, y1), 0.045, color);
      add(corner(j, y0), corner(i, y1), 0.045, color);
      add(corner(i, y1), corner(j, y1), 0.055, color);
    }
  }
  add([0, lattice, 0], [0, height, 0], 0.03, STEEL);                     // lightning rod
  add([-halfWidth(lattice), lattice, 0], [halfWidth(lattice), lattice, 0], 0.04, STEEL);

  // Ladder up the north face, which tells one side of the tower from the others.
  for (let bay = 0; bay < BAYS; bay++) {
    const [y0, y1] = [levels[bay]!, levels[bay + 1]!];
    for (const x of [-0.25, 0.25]) {
      add([x, y0, -halfWidth(y0) - 0.12], [x, y1, -halfWidth(y1) - 0.12], 0.03, STEEL);
    }
  }

  const boxes: Box[] = [];
  for (const level of ANTENNA_LEVELS) {
    const y = height * level;
    const reach = halfWidth(y) + 0.9;
    for (const yaw of SECTORS) {
      const [fx, fz] = heading(yaw);
      const [sx, sz] = heading(yaw + 90);
      const at = (side: number, out: number, up: number): Point =>
        [fx * out + sx * side, y + up, fz * out + sz * side];
      for (const up of [-0.6, 0.6]) {
        add(at(-1.3, reach - 0.2, up), at(1.3, reach - 0.2, up), 0.04, STEEL);
        add(at(0, 0, up), at(0, reach - 0.2, up), 0.05, STEEL);
      }
      for (const side of [-1.1, 0, 1.1]) {
        boxes.push({ center: at(side, reach, 0), size: [0.34, 2.1, 0.18], yaw, color: PANEL });
      }
    }
  }
  // Equipment cabin on the ground, to the south-east.
  boxes.push({ center: [6.2, 1.3, 5], size: [3.4, 2.6, 2.4], yaw: 0, color: '#b9c2bd' });

  const dishes: Dish[] = [[0.62, 100, 0.9], [0.41, 215, 0.6]].map(([level, yaw, radius]) => {
    const y = height * level!;
    const [fx, fz] = heading(yaw!);
    const out = halfWidth(y) + 0.6;
    add([0, y, 0], [fx * out, y, fz * out], 0.06, STEEL);
    return { center: [fx * out, y, fz * out], radius: radius!, yaw: yaw!, color: '#ffffff' };
  });

  return {
    members, boxes, dishes,
    outline: [...levels, height].map((y) => ({ y, halfWidth: halfWidth(y) })),
  };
}
