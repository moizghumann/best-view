/** Something that moves like a weight on a spring: it carries its speed along when the goal changes. */
export interface Moving { at: number; speed: number }

/**
 * Moves on by `ms` milliseconds. `pace` is how quick the spring is, in radians a second. A
 * `damping` of 1 settles without passing the goal, and less swings a little past it.
 */
export function spring(now: Moving, goal: number, ms: number, pace: number, damping: number): Moving {
  let { at, speed } = now;
  let left = Math.min(ms, 100) / 1000;
  while (left > 1e-6) {
    const step = Math.min(left, 1 / 240);
    speed += (pace * pace * (goal - at) - 2 * damping * pace * speed) * step;
    at += speed * step;
    left -= step;
  }
  return { at, speed };
}

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
