import { expect, test } from 'vitest';
import { Vector3 } from 'three';
import { djiQuaternion, verticalFov } from '../src/data/dji.ts';

const looksAlong = (yaw: number, pitch: number) =>
  new Vector3(0, 0, -1).applyQuaternion(djiQuaternion(yaw, pitch, 0));

const expectDirection = (actual: Vector3, x: number, y: number, z: number) =>
  expect(actual.distanceTo(new Vector3(x, y, z))).toBeLessThan(1e-9);

test('yaw 0, pitch 0 looks north', () => expectDirection(looksAlong(0, 0), 0, 0, -1));
test('yaw 90 looks east', () => expectDirection(looksAlong(90, 0), 1, 0, 0));
test('pitch -90 looks straight down', () => expectDirection(looksAlong(0, -90), 0, -1, 0));
test('pitch -90 looks straight down whatever the yaw', () =>
  expectDirection(looksAlong(135, -90), 0, -1, 0));

test('a Mavic 2 Pro photo has a vertical field of view of 46.4 degrees', () => {
  expect(verticalFov(28, 5472, 3648)).toBeCloseTo(46.4, 1);
});
