import { expect, test } from 'vitest';
import type { Points } from '../src/data/ply.ts';
import { groundAndTop, splitCloud } from '../src/data/towerPoints.ts';

/** A 40 m mast at (5, 5) on flat ground at height 100, with a stray point far above and below. */
function scene(): Points {
  const points: number[][] = [[5, 400, 5], [5, -300, 5]];
  for (let i = 0; i < 4000; i++) points.push([5, 100 + (i / 4000) * 40, 5]);
  for (let x = -50; x < 50; x++) for (let z = -50; z < 50; z++) points.push([x, 100, z]);
  return { xyz: Float32Array.from(points.flat()), rgb: new Uint8Array(points.length * 3) };
}

test('strays do not move the ground or the top', () => {
  const { ground, top } = groundAndTop(scene(), [5, 5]);
  expect(ground).toBeCloseTo(100, 0);
  expect(top).toBeCloseTo(140, 0);
});

test('the tower and the ground around it are separated, within reach and within the limits', () => {
  const cloud = scene();
  for (let i = 1; i < cloud.xyz.length; i += 3) cloud.xyz[i]! -= 100;
  const { tower, surroundings } = splitCloud(cloud, [5, 5], 20, { tower: 1000, surroundings: 1e6 });
  expect(tower.xyz).toHaveLength(3000);
  const heights = Array.from({ length: 1000 }, (_, i) => tower.xyz[i * 3 + 1]!);
  expect(Math.min(...heights)).toBeGreaterThan(2);
  const early = heights.slice(0, 200);                     // any first part samples the whole mast
  expect(early.reduce((a, b) => a + b) / 200).toBeCloseTo(21, -1);
  const farthest = Math.max(...Array.from({ length: surroundings.xyz.length / 3 }, (_, i) =>
    Math.hypot(surroundings.xyz[i * 3]! - 5, surroundings.xyz[i * 3 + 2]! - 5)));
  expect(farthest).toBeGreaterThan(19);
  expect(farthest).toBeLessThan(20);
});
