import { MathUtils, Vector3 } from 'three';
import type { Points } from '../data/ply.ts';
import { towerShape, type Point } from './towerShape.ts';

const TOWER_POINTS = 600_000;
const GROUND_POINTS = 250_000;
const GROUND_REACH = 120;

/** Points spread evenly over the stand-in tower, for when there is no reconstruction yet. */
export function sketchTower(center: Vector3, height: number): { tower: Points; surroundings: Points } {
  const random = MathUtils.seededRandom;
  random(7);
  const shape = towerShape(height);

  /** Each part of the tower, how much surface it has, and how to pick a spot on it. */
  const parts: { area: number; color: number; spot: () => Point }[] = [];
  for (const { a, b, radius } of shape.members) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    parts.push({
      area: length * radius, color: 150,
      spot: () => {
        const t = random();
        const off = () => (random() - 0.5) * 1.5 * radius;
        return [
          a[0] + (b[0] - a[0]) * t + off(), a[1] + (b[1] - a[1]) * t + off(), a[2] + (b[2] - a[2]) * t + off()];
      },
    });
  }
  for (const { center: c, size, yaw } of shape.boxes) {
    const [cos, sin] = [Math.cos(MathUtils.degToRad(yaw)), Math.sin(MathUtils.degToRad(yaw))];
    parts.push({
      area: size[1] * (size[0] + size[2]) * 0.6, color: 225,
      spot: () => {
        const side = random() < size[0] / (size[0] + size[2]);
        const edge = random() < 0.5 ? -0.5 : 0.5;
        const x = (side ? random() - 0.5 : edge) * size[0];
        const z = (side ? edge : random() - 0.5) * size[2];
        return [c[0] + x * cos - z * sin, c[1] + (random() - 0.5) * size[1], c[2] + x * sin + z * cos];
      },
    });
  }
  for (const { center: c, radius, yaw } of shape.dishes) {
    const [cos, sin] = [Math.cos(MathUtils.degToRad(yaw)), Math.sin(MathUtils.degToRad(yaw))];
    parts.push({
      area: radius * radius * 3, color: 235,
      spot: () => {
        const [r, a] = [radius * Math.sqrt(random()), random() * 2 * Math.PI];
        return [c[0] + r * Math.cos(a) * cos, c[1] + r * Math.sin(a), c[2] + r * Math.cos(a) * sin];
      },
    });
  }

  const upTo: number[] = [];
  let area = 0;
  for (const part of parts) upTo.push(area += part.area);
  const tower: Points = { xyz: new Float32Array(TOWER_POINTS * 3), rgb: new Uint8Array(TOWER_POINTS * 3) };
  for (let i = 0; i < TOWER_POINTS; i++) {
    const pick = random() * area;
    let [low, high] = [0, upTo.length - 1];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (upTo[middle]! < pick) low = middle + 1; else high = middle;
    }
    const { spot, color } = parts[low]!;
    const [x, y, z] = spot();
    tower.xyz.set([x + center.x, y, z + center.z], i * 3);
    tower.rgb.fill(color + random() * 20, i * 3, i * 3 + 3);
  }

  const surroundings: Points = {
    xyz: new Float32Array(GROUND_POINTS * 3), rgb: new Uint8Array(GROUND_POINTS * 3).fill(110) };
  for (let i = 0; i < GROUND_POINTS; i++) {
    const [r, a] = [GROUND_REACH * random(), random() * 2 * Math.PI];
    surroundings.xyz.set([center.x + r * Math.cos(a), 0, center.z + r * Math.sin(a)], i * 3);
  }
  return { tower, surroundings };
}
