import { expect, test } from 'vitest';
import { spring } from '../src/spring.ts';

/** Where a spring has been, frame by frame. */
const run = (damping: number, ms = 16, frames = 90) => {
  const path: number[] = [];
  let now = { at: 0, speed: 0 };
  for (let i = 0; i < frames; i++) path.push((now = spring(now, 1, ms, 16, damping)).at);
  return path;
};

test('comes to rest at its goal', () => {
  expect(run(0.6).at(-1)).toBeCloseTo(1, 3);
});

test('swings past the goal only when it is loose', () => {
  expect(Math.max(...run(1))).toBeLessThanOrEqual(1.001);
  expect(Math.max(...run(0.5))).toBeGreaterThan(1.05);
});

test('stays steady when frames come slowly', () => {
  expect(run(0.6, 500, 20).at(-1)).toBeCloseTo(1, 2);
});
