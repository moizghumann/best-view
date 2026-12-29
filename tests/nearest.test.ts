import { expect, test } from 'vitest';
import { nearestAround } from '../src/match/nearest.ts';

/** A square of 5 a side with nothing in it but the given depths, by place from the middle. */
const around = (...spots: [x: number, y: number, depth: number][]) => {
  const depths = new Float32Array(25).fill(1);
  for (const [x, y, depth] of spots) depths[(y + 2) * 5 + x + 2] = depth;
  return depths;
};
const metres = (depth: number) => depth * 100;

test('picks what is in front', () => {
  expect(nearestAround(around([0, 0, 0.75], [1, 0, 0.5]), 2, metres)).toEqual({ x: 1, y: 0, depth: 0.5 });
});

test('picks what lies closer to the click when both are about as far away', () => {
  expect(nearestAround(around([0, 0, 0.5], [2, 0, 0.4999]), 2, metres)).toMatchObject({ x: 0, y: 0 });
});

test('finds nothing where there is nothing, or only in the corners', () => {
  expect(nearestAround(around(), 2, metres)).toBeNull();
  expect(nearestAround(around([2, 2, 0.5]), 2, metres)).toBeNull();
});
