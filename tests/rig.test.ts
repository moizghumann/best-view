import { expect, test } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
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

test('zooming in heads for the height under the pointer, and stops before the steel', () => {
  const { camera, rig } = start(new Vector3(63, 30, -4), center.clone().setY(30));
  const top = { origin: camera.position.clone(), direction: center.clone().setY(55).sub(camera.position).normalize() };
  for (let i = 0; i < 60; i++) rig.zoom(0.9, top);
  settle(rig);
  expect(away(camera)).toBeGreaterThan(5);
  expect(rig.distance).toBeCloseTo(7, 3);
  expect(rig.heightAlong(camera.position, camera.getWorldDirection(new Vector3())).height).toBeGreaterThan(48);
});

test('zooming at something beside the tower still closes in on the tower', () => {
  const { camera, rig } = start(new Vector3(63, 30, -4), center.clone().setY(30));
  rig.zoom(0.5, { origin: camera.position.clone(), direction: new Vector3(-1, -0.5, 1).normalize() });
  settle(rig);
  const seen = rig.heightAlong(camera.position, camera.getWorldDirection(new Vector3()));
  expect(seen.height).toBeCloseTo(30, 3);
  expect(seen.apart).toBeCloseTo(0, 3);
});

test('zooming out brings back the whole tower, and the camera never goes under the ground', () => {
  const { camera, rig } = start(new Vector3(12, 57, -4), center.clone().setY(57));
  for (let i = 0; i < 60; i++) rig.zoom(1.1, null);
  settle(rig);
  expect(rig.distance).toBeCloseTo(190, 3);
  const middle = rig.heightAlong(camera.position, camera.getWorldDirection(new Vector3())).height;
  expect(Math.abs(middle - 30)).toBeLessThan(3);
  rig.turn(0, -9);
  settle(rig);
  expect(camera.position.y).toBeGreaterThanOrEqual(1.4);
});
