import { expect, test } from 'vitest';
import { EVERYTHING, Opening } from '../src/scene/opening.ts';

function play(frame: number, each: (opening: Opening) => void = () => {}) {
  const opening = new Opening(60);
  let time = 0;
  while (!opening.done && time < 60) {
    time += frame;
    opening.step(frame);
    each(opening);
  }
  return { opening, time };
}

test('the tower and the land only ever grow, and everything is there after three seconds', () => {
  let [risen, spread] = [0, 0];
  const { opening, time } = play(1 / 60, (now) => {
    expect(now.risen).toBeGreaterThanOrEqual(risen);
    expect(now.spread).toBeGreaterThanOrEqual(spread);
    [risen, spread] = [now.risen, now.spread];
  });
  expect(time).toBeLessThan(3);
  expect([opening.risen, opening.spread]).toEqual([EVERYTHING, EVERYTHING]);
});

test('a computer that draws two frames a second is not kept waiting', () => {
  expect(play(0.5).time).toBeLessThan(7);
});
