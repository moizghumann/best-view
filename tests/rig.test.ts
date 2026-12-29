import { expect, test } from 'vitest';
import { PerspectiveCamera, Vector2, Vector3 } from 'three';
import { Rig } from '../src/scene/rig.ts';

const center = new Vector3(3, 0, -4);
const HEIGHT = 60;

/** A camera at `from` that looks at `at`, taken over by a rig. */
function start(from: Vector3, at: Vector3) {
  const camera = new PerspectiveCamera(46, 1.5, 0.3, 1500);
  camera.position.copy(from);
  camera.lookAt(at);
  camera.updateMatrixWorld();
  const rig = new Rig(camera, center, HEIGHT, 190);
  rig.adopt();
  return { camera, rig };
}
const settle = (rig: Rig) => { for (let i = 0; i < 400; i++) rig.step(16); };
/** Metres from the camera to the tower's centre line. */
const away = (camera: PerspectiveCamera) => Math.hypot(camera.position.x - center.x, camera.position.z - center.z);

test('taking over changes nothing, also when the view looks past the tower', () => {
  const { camera, rig } = start(new Vector3(20, 40, 6), new Vector3(7, 35, 0));
  const [position, turned] = [camera.position.clone(), camera.quaternion.clone()];
  settle(rig);
  expect(camera.position.distanceTo(position)).toBeLessThan(1e-9);
  expect(camera.quaternion.angleTo(turned)).toBeLessThan(1e-6);
});

test('turning all the way round stays at the same distance from the tower at every step', () => {
  const { camera, rig } = start(new Vector3(20, 40, 6), new Vector3(7, 35, 0));
  const before = away(camera);
  for (let i = 0; i < 200; i++) {
    rig.turn(Math.PI / 100, 0);
    rig.step(16);
    expect(away(camera)).toBeCloseTo(before, 6);
  }
});

test('the tower comes to the middle of the view once it is turned', () => {
  const { camera, rig } = start(new Vector3(20, 40, 6), new Vector3(10, 35, 2));
  for (let i = 0; i < 200; i++) { rig.turn(0.01, 0); rig.step(16); }
  settle(rig);
  const seen = rig.heightAlong(camera.position, camera.getWorldDirection(new Vector3()));
  expect(seen.apart).toBeLessThan(0.2);
});

/** The height on the centre line that the middle of the view shows. */
const middle = (rig: Rig, camera: PerspectiveCamera) =>
  rig.heightAlong(camera.position, camera.getWorldDirection(new Vector3())).height;
/** Where a height on the centre line falls on the canvas, from -1 at the bottom to 1 at the top. */
const onCanvas = (camera: PerspectiveCamera, height: number) => {
  camera.updateMatrixWorld();
  return center.clone().setY(height).project(camera).y;
};

test('zooming in keeps what is under the pointer there, and stops before the steel', () => {
  const { camera, rig } = start(new Vector3(33, 30, -4), center.clone().setY(30));
  const pointer = new Vector2(0, onCanvas(camera, 38));
  for (let i = 0; i < 8; i++) rig.zoom(0.9, pointer);
  settle(rig);
  expect(onCanvas(camera, 38)).toBeCloseTo(pointer.y, 4);
  for (let i = 0; i < 60; i++) rig.zoom(0.9, pointer);
  settle(rig);
  expect(rig.distance).toBeCloseTo(7, 3);
  expect(away(camera)).toBeGreaterThan(5);
});

test('from far out, zooming in at the top ends at the top, and at the foot at the foot', () => {
  for (const height of [58, 3]) {
    const { camera, rig } = start(new Vector3(103, 30, -4), center.clone().setY(30));
    const pointer = new Vector2(0, onCanvas(camera, height));
    for (let i = 0; i < 80; i++) { rig.zoom(0.95, pointer); rig.step(16); }
    settle(rig);
    expect(Math.abs(middle(rig, camera) - height)).toBeLessThan(6);
  }
});

test('zooming in beside the tower still closes in on the tower', () => {
  const { camera, rig } = start(new Vector3(33, 30, -4), center.clone().setY(30));
  rig.zoom(0.5, new Vector2(0.95, -0.4));
  settle(rig);
  const seen = rig.heightAlong(camera.position, camera.getWorldDirection(new Vector3()));
  expect(seen.height).toBeCloseTo(30, 3);
  expect(seen.apart).toBeCloseTo(0, 3);
});

test.each([57, 40, 20, 4])('zooming out from %i m up stays there until most of the tower is in view', (height) => {
  const { camera, rig } = start(new Vector3(12, height, -4), center.clone().setY(height));
  let last = rig.distance;
  while (rig.distance < 48) {
    rig.zoom(1.05, new Vector2(0.3, -0.7));                // wherever the pointer is
    settle(rig);
    expect(rig.distance).toBeGreaterThan(last);
    last = rig.distance;
    expect(middle(rig, camera)).toBeCloseTo(height, 6);
  }
});

test('what the person looked at never leaves the view, however far they zoom out', () => {
  for (const height of [60, 45, 15, 0]) {
    const { camera, rig } = start(new Vector3(12, Math.max(height, 2), -4), center.clone().setY(height));
    for (let i = 0; i < 80; i++) {
      rig.zoom(1.04, null);
      settle(rig);
      expect(Math.abs(onCanvas(camera, height))).toBeLessThan(0.85);
    }
  }
});

test('zooming out and in again comes back to the same view', () => {
  for (const out of [1.5, 4, 20]) {
    const { camera, rig } = start(new Vector3(12, 52, -4), center.clone().setY(57));
    const [position, turned] = [camera.position.clone(), camera.quaternion.clone()];
    for (let i = 0; i < 20; i++) rig.zoom(out ** 0.05, null);
    settle(rig);
    rig.zoom(Math.hypot(9, 5) / rig.distance, null);
    settle(rig);
    expect(camera.position.distanceTo(position)).toBeLessThan(1e-3);
    expect(camera.quaternion.angleTo(turned)).toBeLessThan(1e-4);
  }
});

test('a low view that zooms out over the trees goes back down when it zooms in', () => {
  const { camera, rig } = start(new Vector3(12, 2, -4), center.clone().setY(6));
  const position = camera.position.clone();
  const near = rig.distance;
  for (let i = 0; i < 40; i++) { rig.zoom(1.05, null); rig.step(16); }
  settle(rig);
  expect(camera.position.y).toBeGreaterThan(3);
  rig.zoom(near / rig.distance, null);
  settle(rig);
  expect(camera.position.distanceTo(position)).toBeLessThan(1e-3);
});

test('moving up and down follows the hand at every distance, and stops at the ends of the tower', () => {
  for (const distance of [10, 40, 60, 90, 180]) {
    const { camera, rig } = start(new Vector3(3 + distance, 48, -4), center.clone().setY(30));
    const before = middle(rig, camera);
    rig.climb(8);
    settle(rig);
    expect(middle(rig, camera) - before).toBeCloseTo(8, 2);
    rig.climb(200);
    rig.climb(-8);                                         // comes back at once, however far past the end it was
    settle(rig);
    expect(middle(rig, camera)).toBeCloseTo(HEIGHT - 8, 2);
  }
});

test('turning, zooming and moving at the same time never jump', () => {
  const { camera, rig } = start(new Vector3(12, 57, -4), center.clone().setY(57));
  let seed = 3;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < 4000; i++) {
    const before = camera.position.clone();
    const act = random();
    if (act < 0.3) rig.turn(random() * 0.1 - 0.05, random() * 0.1 - 0.05);
    else if (act < 0.6) rig.zoom(0.93 + random() * 0.14, random() < 0.5 ? new Vector2(random() * 2 - 1, random() * 2 - 1) : null);
    else if (act < 0.7) rig.climb(random() * 4 - 2);
    rig.step(16);
    expect(camera.position.toArray().every(Number.isFinite)).toBe(true);
    expect(camera.position.y).toBeGreaterThan(1.4);
    expect(camera.position.distanceTo(before)).toBeLessThan(rig.distance * 0.2);
    const seen = rig.heightAlong(camera.position, camera.getWorldDirection(new Vector3()));
    expect(seen.apart).toBeLessThan(0.01);
    expect(seen.height).toBeGreaterThan(-0.01);
    expect(seen.height).toBeLessThan(HEIGHT + 0.01);
  }
});

test('zooming out brings back the whole tower, and the camera never goes under the ground', () => {
  const { camera, rig } = start(new Vector3(12, 57, -4), center.clone().setY(57));
  for (let i = 0; i < 60; i++) rig.zoom(1.1, null);
  settle(rig);
  expect(rig.distance).toBeCloseTo(190, 3);
  expect(Math.abs(middle(rig, camera) - 30)).toBeLessThan(3);
  rig.turn(0, -9);
  settle(rig);
  expect(camera.position.y).toBeGreaterThanOrEqual(1.4);
});
