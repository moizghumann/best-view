import { MathUtils } from 'three';

/** Seconds since everything was ready: the tower builds itself, and the land follows from its foot. */
const RISES = [0, 2.4] as const;
const SPREADS = [1.1, 4] as const;
/** When the points start to turn into the 3D model, and when all is done. */
export const TURNS = 2.4;
const ENDS = 4.6;
/** Further than anything reaches. */
export const EVERYTHING = 1e6;
/** The most a slow frame moves it on, so that a hitch never skips a part, and the longest it may take. */
const LONGEST_STEP = 0.1;
const PATIENCE = 8;

/** The first seconds: the tower builds itself out of points while the view closes in from far away. */
export class Opening {
  /** Seconds since everything was ready. */
  at = 0;
  private real = 0;
  private readonly height: number;
  private readonly farthest: number;

  /** `farthest` is how far out the land reaches, in metres. */
  constructor(height: number, farthest = 300) {
    this.height = height;
    this.farthest = farthest;
  }

  get done() { return this.at >= ENDS; }

  /** The height in metres up to which the tower stands. */
  get risen() {
    return this.done ? EVERYTHING : MathUtils.smoothstep(this.at, ...RISES) * (this.height * 1.2 + 8);
  }

  /** How far out from its foot the land has come, in metres. */
  get spread() {
    if (this.done) return EVERYTHING;
    return MathUtils.smoothstep(this.at, ...SPREADS) * this.farthest * 1.5;
  }

  /** How much of the way in the view has come, from 0 to 1: off quickly, and a long glide in. */
  get closed() {
    return MathUtils.smootherstep(1 - (1 - Math.min(this.at / ENDS, 1)) ** 1.25, 0, 1);
  }

  /** Moves on by a number of seconds. */
  step(passed: number) {
    this.real += passed;
    this.at += Math.min(passed, LONGEST_STEP);
    if (this.real > PATIENCE) this.finish();
  }

  /** Skips to the end. */
  finish() { this.at = ENDS; }
}
