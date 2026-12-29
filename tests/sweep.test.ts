import { expect, test } from 'vitest';
import { Sweep } from '../src/scene/sweep.ts';

const HEIGHT = 60;
const both = { clean: true, scanned: true };
const clean = { share: 1, scanned: false };
const scanned = { share: 1, scanned: true };
const points = { share: 0, scanned: false };
/** Runs until nothing changes, and gives the milliseconds that took. */
function run(sweep: Sweep, wanted: typeof clean, ready = both, each = () => {}) {
  let time = 0;
  while (sweep.step(wanted, ready, 16)) { time += 16; each(); }
  return time;
}

test('points and model change places from the ground up, and back down, in about a second', () => {
  const sweep = new Sweep(HEIGHT);
  let last = sweep.model;
  expect(last).toBeLessThan(-10);
  const up = run(sweep, clean, both, () => { expect(sweep.model).toBeGreaterThanOrEqual(last); last = sweep.model; });
  expect(sweep.model).toBeGreaterThan(HEIGHT + 10);
  const down = run(sweep, points, both, () => { expect(sweep.model).toBeLessThanOrEqual(last); last = sweep.model; });
  for (const time of [up, down]) { expect(time).toBeGreaterThan(700); expect(time).toBeLessThan(1700); }
  expect(sweep.uses).toEqual({ clean: false, scanned: false });
});

test('clean and scanned change places the same way, with a model all the time', () => {
  const sweep = new Sweep(HEIGHT);
  run(sweep, clean);
  let shared = 0;
  const time = run(sweep, scanned, both, () => {
    expect(sweep.model).toBeGreaterThan(HEIGHT);
    if (sweep.uses.clean && sweep.uses.scanned) shared++;
  });
  expect(time).toBeGreaterThan(700);
  expect(shared).toBeGreaterThan(40);
  expect(sweep.uses).toEqual({ clean: false, scanned: true });
  run(sweep, clean);
  expect(sweep.uses).toEqual({ clean: true, scanned: false });
});

test('waits for a model, and keeps showing what is there', () => {
  const sweep = new Sweep(HEIGHT);
  expect(sweep.step(clean, { clean: false, scanned: false }, 16)).toBe(false);
  expect(sweep.uses).toEqual({ clean: false, scanned: false });
  run(sweep, clean);
  expect(sweep.step(scanned, { clean: true, scanned: false }, 16)).toBe(false);
  expect(sweep.uses).toEqual({ clean: true, scanned: false });
});

test('a slow frame never swallows the change', () => {
  const sweep = new Sweep(HEIGHT);
  let largest = 0;
  for (let i = 0; i < 100; i++) {
    const before = sweep.model;
    sweep.step(clean, both, 400);
    largest = Math.max(largest, sweep.model - before);
  }
  expect(largest).toBeLessThan(6);
});

test('turning round half way goes on from there, whatever is clicked', () => {
  const sweep = new Sweep(HEIGHT);
  let [model, scan] = [sweep.model, sweep.scan];
  let seed = 9;
  let wanted = clean;
  for (let i = 0; i < 3000; i++) {
    seed = seed * 16807 % 2147483647;
    if (seed % 25 === 0) wanted = [points, clean, scanned][seed % 3]!;
    const inSight = sweep.uses.clean || sweep.uses.scanned;
    sweep.step(wanted, both, 16);
    expect(Math.abs(sweep.model - model)).toBeLessThan(3);
    if (inSight) expect(Math.abs(sweep.scan - scan)).toBeLessThan(3);
    [model, scan] = [sweep.model, sweep.scan];
  }
});

test('without motion it changes at once', () => {
  const sweep = new Sweep(HEIGHT);
  sweep.step(scanned, both, 16, true);
  expect(sweep.uses).toEqual({ clean: false, scanned: true });
  expect(sweep.step(scanned, both, 16, true)).toBe(false);
});
