import { expect, test } from 'vitest';
import type { Points } from '../src/data/ply.ts';
import { groundAndTop, join, ring, splitCloud } from '../src/data/towerPoints.ts';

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

test('the tower and the ground around it are separated, within the limits', () => {
  const cloud = scene();
  for (let i = 1; i < cloud.xyz.length; i += 3) cloud.xyz[i]! -= 100;
  const { tower, surroundings } = splitCloud(cloud, [5, 5], { tower: 1000, surroundings: 1e6 });
  expect(tower.xyz.length / 3).toBeGreaterThan(900);
  expect(tower.xyz.length / 3).toBeLessThanOrEqual(1000);
  const heights = Array.from({ length: tower.xyz.length / 3 }, (_, i) => tower.xyz[i * 3 + 1]!);
  expect(Math.min(...heights)).toBeGreaterThan(2);
  const early = heights.slice(0, 200);                     // any first part samples the whole mast
  expect(early.reduce((a, b) => a + b) / 200).toBeCloseTo(21, -1);
  const all = splitCloud(cloud, [5, 5], { tower: 1e6, surroundings: 1e6 });
  expect(all.tower.xyz.length + all.surroundings.xyz.length).toBe(cloud.xyz.length);
  expect(all.surroundings.xyz).toHaveLength(surroundings.xyz.length);
});

test('rings of two clouds join without a gap or an overlap', () => {
  const cloud = scene();
  const [inner, outer] = [ring(cloud, [5, 5], 0, 20), ring(cloud, [5, 5], 20, 1000)];
  expect(join([inner, outer]).xyz).toHaveLength(cloud.xyz.length);
  for (let i = 0; i < outer.xyz.length; i += 3) {
    expect(Math.hypot(outer.xyz[i]! - 5, outer.xyz[i + 2]! - 5)).toBeGreaterThanOrEqual(20);
  }
});

test('only the crowded parts are thinned', () => {
  const crowd = Array.from({ length: 5000 }, (_, i) => [20 + (i % 70) * 0.01, 0.1, 20.1]);
  const sparse = Array.from({ length: 500 }, (_, i) => [100 + i, 0.1, 100]);
  const cloud = { xyz: Float32Array.from([...crowd, ...sparse].flat()), rgb: new Uint8Array(16500) };
  const { surroundings } = splitCloud(cloud, [0, 0], { tower: 10, surroundings: 1500 });
  const far = surroundings.xyz.filter((v, i) => i % 3 === 0 && v >= 100);
  expect(far).toHaveLength(500);
  expect(surroundings.xyz.length / 3).toBeGreaterThan(1400);
  expect(surroundings.xyz.length / 3).toBeLessThanOrEqual(1500);
});
