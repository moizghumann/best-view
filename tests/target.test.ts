import { expect, test } from 'vitest';
import { Vector3 } from 'three';
import { solidOf } from '../src/data/scan.ts';
import { sketchTower } from '../src/scene/sketch.ts';
import { findTarget } from '../src/match/target.ts';

const center = new Vector3(12, 0, -8);
const height = 45;
const solid = solidOf(sketchTower(center, height), center);
const target = (from: Vector3, to: Vector3) =>
  findTarget(from, to.clone().sub(from).normalize(), solid, center, height);

test('a view of the tower lands on its near side', () => {
  const from = center.clone().add(new Vector3(30, 20, 0));
  const hit = target(from, center.clone().setY(20))!;
  expect(hit.y).toBeCloseTo(20, 0);
  expect(hit.x).toBeGreaterThan(center.x);
  expect(hit.x).toBeLessThan(center.x + 5);
});

test('looking between the struts still lands on the tower, not on what is behind it', () => {
  // Sweep down the lattice in small steps: the target moves by a cell at most.
  let last: Vector3 | null = null;
  for (let y = 26; y > 24; y -= 0.05) {
    const hit = target(center.clone().add(new Vector3(30, y, 0.3)), center.clone().setY(y))!;
    if (last) expect(hit.distanceTo(last)).toBeLessThan(1.5);
    last = hit;
  }
});

test('a near miss uses the point on the ray closest to the centre line', () => {
  const from = center.clone().add(new Vector3(0, 10, 30));
  const hit = target(from, center.clone().add(new Vector3(8, 10, 0)))!;
  const toHit = hit.clone().sub(from).normalize();
  const toAim = center.clone().add(new Vector3(8, 10, 0)).sub(from).normalize();
  expect(toHit.angleTo(toAim)).toBeLessThan(1e-3);
  expect(Math.hypot(hit.x - center.x, hit.z - center.z)).toBeLessThan(8);
});

test('looking away from the tower has no target', () => {
  const from = center.clone().add(new Vector3(0, 10, 30));
  expect(target(from, from.clone().add(new Vector3(0, 0, 10)))).toBeNull();
});

test('the tower hides what is behind it, but not its own near side', () => {
  const from = center.clone().add(new Vector3(20, 10, 0));
  expect(solid.hides(from, center.clone().add(new Vector3(-20, 10, 0)))).toBe(true);
  expect(solid.hides(from, center.clone().add(new Vector3(2, 10, 0)))).toBe(false);
  expect(solid.hides(from, center.clone().add(new Vector3(10, 10, 30)))).toBe(false);
});
