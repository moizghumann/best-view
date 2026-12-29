import { expect, test } from 'vitest';
import { Sweep } from '../src/scene/sweep.ts';

const HEIGHT = 60;
/** Runs until nothing changes, and gives the milliseconds that took. */
function run(sweep: Sweep, share: number, each = () => {}) {
  let time = 0;
  while (sweep.step(share, true, 16)) { time += 16; each(); }
  return time;
}

test('points and model change places from the ground up, and back down, in about a second', () => {
  const sweep = new Sweep(HEIGHT);
  let last = sweep.model;
  expect(last).toBeLessThan(-10);
  const up = run(sweep, 1, () => { expect(sweep.model).toBeGreaterThanOrEqual(last); last = sweep.model; });
  expect(sweep.model).toBeGreaterThan(HEIGHT + 10);
  expect(sweep.used).toBe(true);
  expect(up).toBeGreaterThan(700);
  expect(up).toBeLessThan(1700);
  run(sweep, 0);
  expect(sweep.used).toBe(false);
});

test('nothing changes until the model is there', () => {
  const sweep = new Sweep(HEIGHT);
  expect(sweep.step(1, false, 16)).toBe(false);
  expect(sweep.used).toBe(false);
  expect(sweep.step(1, true, 16)).toBe(true);
});

test('a change of mind turns the change round without a jump, however slow a frame is', () => {
  const sweep = new Sweep(HEIGHT);
  let model = sweep.model;
  for (let i = 0; i < 400; i++) {
    sweep.step(i % 50 < 30 ? 1 : 0, true, i % 7 ? 16 : 900);
    expect(Math.abs(sweep.model - model)).toBeLessThan(8);
    model = sweep.model;
  }
});

test('without motion it changes at once', () => {
  const sweep = new Sweep(HEIGHT);
  expect(sweep.step(1, true, 16, true)).toBe(true);
  expect(sweep.model).toBeGreaterThan(HEIGHT);
  expect(sweep.step(1, true, 16, true)).toBe(false);
});
