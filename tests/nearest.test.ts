import { expect, test } from 'vitest';
import { Ray, Vector3 } from 'three';
import { pointUnder } from '../src/match/nearest.ts';

const ray = new Ray(new Vector3(0, 0, 0), new Vector3(0, 0, -1));

test('a click picks the nearest point under it, not one behind it or beside it', () => {
  const cloud = Float32Array.from([0, 0, -30, 0.01, 0, -10, 3, 0, -5, 0, 0, 4]);
  expect(pointUnder(ray, [cloud], 0.005)!.z).toBe(-10);
});

test('a click on nothing picks nothing', () => {
  expect(pointUnder(ray, [Float32Array.from([3, 0, -5])], 0.005)).toBeNull();
});
