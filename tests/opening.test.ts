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

test('the tower and the land only grow, the view only comes closer, and all is there within five seconds', () => {
  let [risen, spread, closed] = [0, 0, 0];
  const { opening, time } = play(1 / 60, (now) => {
    expect(now.risen).toBeGreaterThanOrEqual(risen);
    expect(now.spread).toBeGreaterThanOrEqual(spread);
    expect(now.closed).toBeGreaterThanOrEqual(closed);
    [risen, spread, closed] = [now.risen, now.spread, now.closed];
  });
  expect(time).toBeLessThan(5);
  expect([opening.risen, opening.spread, opening.closed]).toEqual([EVERYTHING, EVERYTHING, 1]);
});

test('a computer that draws two frames a second is not kept waiting', () => {
  expect(play(0.5).time).toBeLessThan(9);
});
