import { expect, test } from 'vitest';
import type { Points } from '../src/data/ply.ts';
import { removeStrays } from '../src/data/strays.ts';

const cloud = (points: number[][]): Points =>
  ({ xyz: Float32Array.from(points.flat()), rgb: new Uint8Array(points.length * 3).fill(9) });

test('ground and tower stay, and loose or floating groups go', () => {
  const solid: number[][] = [];
  for (let x = -60; x < 60; x += 0.5) for (let z = -60; z < 60; z += 0.5) solid.push([x, 0, z]);
  for (let y = 0; y < 50; y += 0.05) solid.push([0, y, 0]);
  const speck = Array.from({ length: 50 }, (_, i) => [20 + i * 0.01, 5, 20]);
  const cloudlet = Array.from({ length: 3000 }, (_, i) => [50 + (i % 50) * 0.05, 30, 50 + i * 0.001]);
  const cleaned = removeStrays(cloud([...solid, ...speck, ...cloudlet]), [0, 0]);
  expect(cleaned).toEqual(cloud(solid));
});
