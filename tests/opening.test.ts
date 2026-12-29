import { Vector3 } from 'three';
import { expect, test } from 'vitest';
import { EVERYTHING, Opening } from '../src/scene/opening.ts';

const HEIGHT = 60;
const center = new Vector3(3, 0, -2);
const last = { eye: new Vector3(60, 65, 90), aim: new Vector3(3, 30, -2) };
const FRAME = 1 / 60;

/** Plays the opening, with everything loaded after a number of seconds. */
function play(loadedAfter: number, each: (opening: Opening, time: number) => void = () => {}, frame = FRAME) {
  const opening = new Opening(HEIGHT);
  let time = 0;
  while (!opening.done && time < 120) {
    time += frame;
    opening.step(frame, Math.min(time / loadedAfter, 1), time >= loadedAfter);
    each(opening, time);
  }
  return { opening, time };
}

test('the flights keep pace with a slow download, and the tower waits for all of it', () => {
  play(10, (opening, time) => {
    if (time < 10) {
      expect(opening.at).toBeLessThan(0);
      expect(opening.flown).toBeLessThanOrEqual(time / 10 + 1e-9);
      expect(opening.risen).toBe(0);
      expect(opening.spread).toBe(0);
    }
  });
});

test('it is over within seven seconds when everything is there at once', () => {
  expect(play(0.01).time).toBeLessThan(7);
});

test('it ends with everything in sight, the page in place and the view where it should rest', () => {
  const { opening } = play(1);
  expect([opening.risen, opening.spread, opening.slid, opening.trace]).toEqual([EVERYTHING, EVERYTHING, 1, 0]);
  const { eye, aim } = opening.view(last, center);
  expect(eye.distanceTo(last.eye)).toBeLessThan(1e-6);
  expect(aim.distanceTo(last.aim)).toBeLessThan(1e-6);
});

test('the view never jumps, stays above ground and out of the steel', () => {
  for (const loadedAfter of [0.01, 4, 60]) {
    let before: Vector3 | null = null;
    play(loadedAfter, (opening) => {
      const { eye } = opening.view(last, center);
      if (before) expect(eye.distanceTo(before)).toBeLessThan(2.5);
      expect(eye.y).toBeGreaterThan(1.5);
      expect(Math.hypot(eye.x - center.x, eye.z - center.z)).toBeGreaterThan(15);
      before = eye;
    });
  }
});

test('a computer that draws two frames a second is not kept waiting', () => {
  expect(play(0.01, undefined, 0.5).time).toBeLessThan(21);
});

test('taking hold of the view hurries it along', () => {
  const free = play(1).time;
  expect(play(1, (opening) => { if (opening.at > 1) opening.held = true; }).time).toBeLessThan(free - 1.5);
});
