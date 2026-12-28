import { expect, test } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { madeUpPoses } from '../fixtures/madeUpTower.ts';
import { parsePoses } from '../src/data/poses.ts';
import { aimPoint, cardWidth, fittedFov, flightPath } from '../src/scene/framing.ts';

const tower = parsePoses(madeUpPoses());
const photo = tower.photos[0]!;

test('a wide window shows the photo at its own field of view', () => {
  expect(fittedFov(0.8, 1.5, 2)).toBeCloseTo(0.8);
});

test('a narrow window widens until the whole width of the photo fits', () => {
  const fov = fittedFov(0.8, 1.5, 1);
  expect(Math.tan(fov / 2) * 1).toBeCloseTo(Math.tan(0.4) * 1.5);
});

test('looking from a photo at its aim point gives the direction of the photo', () => {
  for (const p of tower.photos) {
    const camera = new PerspectiveCamera();
    camera.position.copy(p.position);
    camera.lookAt(aimPoint(p, tower.center, tower.height));
    expect(camera.quaternion.angleTo(p.quaternion)).toBeLessThan(1e-3);
  }
});

test('flying to the far side goes round the tower, not through it', () => {
  const from = tower.center.clone().add(new Vector3(20, 10, 0));
  const to = tower.center.clone().add(new Vector3(-16, 40, 1));
  const at = flightPath(from, to, tower.center);
  expect(at(0).distanceTo(from)).toBeLessThan(1e-6);
  expect(at(1).distanceTo(to)).toBeLessThan(1e-6);
  for (let t = 0; t <= 1; t += 0.05) {
    const p = at(t).sub(tower.center).setY(0);
    expect(p.length()).toBeGreaterThan(15.9);
  }
});

test('photo cards are small enough not to cover their neighbours', () => {
  const nearest = Math.min(...tower.photos.slice(1).map((p) => p.position.distanceTo(photo.position)));
  expect(cardWidth(tower.photos)).toBeLessThan(nearest);
  expect(cardWidth(tower.photos)).toBeGreaterThan(0.5);
});
