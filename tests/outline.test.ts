import { BoxGeometry, Group, Mesh, Vector3 } from 'three';
import { expect, test } from 'vitest';
import { outline } from '../src/scene/mesh.ts';

const scene = new Group();
const bar = new Mesh(new BoxGeometry(0.2, 30, 0.2));
bar.position.set(3, 15, 0);
scene.add(bar);
const reach = outline(scene, new Vector3());

test('points give way beside a bar at every height it passes, not only at its ends', () => {
  for (let floor = 1; floor < 14; floor++) expect(reach[floor]).toBeCloseTo(3.1 + 0.35, 1);
});

test('the ground, and everything above the model, keeps its points', () => {
  expect(reach[0]).toBe(0);
  expect(reach[40]).toBe(0);
});

test('above the trees every stray point near the tower goes', () => {
  expect(reach[20]).toBeGreaterThan(8);
});
