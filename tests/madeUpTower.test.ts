import { expect, test } from 'vitest';
import { Vector3 } from 'three';
import { madeUpPoses } from '../fixtures/madeUpTower.ts';
import { parsePoses } from '../src/data/poses.ts';
import { towerShape } from '../src/scene/towerShape.ts';

const tower = parsePoses(madeUpPoses());
const flights = [...new Set(tower.photos.map((p) => p.flight))];

test('there are two orbits at different heights', () => {
  expect(flights).toHaveLength(2);
  const heights = flights.map((f) => tower.photos.find((p) => p.flight === f)!.position.y);
  expect(Math.abs(heights[0]! - heights[1]!)).toBeGreaterThan(10);
});

test('each orbit goes all the way round the tower', () => {
  for (const flight of flights) {
    const angles = tower.photos.filter((p) => p.flight === flight)
      .map((p) => Math.atan2(p.position.z - tower.center.z, p.position.x - tower.center.x))
      .sort((a, b) => a - b);
    const gaps = angles.map((a, i) =>
      i ? a - angles[i - 1]! : a + 2 * Math.PI - angles[angles.length - 1]!);
    expect(Math.max(...gaps)).toBeLessThan((15 * Math.PI) / 180);
  }
});

test('every photo points at the tower', () => {
  for (const p of tower.photos) {
    const forward = new Vector3(0, 0, -1).applyQuaternion(p.quaternion);
    const toAxis = tower.center.clone().sub(p.position).setY(0);
    expect(forward.setY(0).angleTo(toAxis)).toBeLessThan(0.05);
  }
});

test('the first photo is the origin, as it is for real flights', () => {
  expect(tower.photos[0]!.position.x).toBeCloseTo(0);
  expect(tower.photos[0]!.position.z).toBeCloseTo(0);
  expect(tower.center.length()).toBeGreaterThan(10);
});

test('the stand-in tower is exactly as tall as asked', () => {
  for (const height of [20, 45, 80]) {
    const tops = towerShape(height).members.flatMap((m) => [m.a[1], m.b[1]]);
    expect(Math.max(...tops)).toBeCloseTo(height);
    expect(Math.min(...tops)).toBeCloseTo(0);
  }
});
