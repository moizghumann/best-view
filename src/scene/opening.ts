import { MathUtils } from 'three';

/** Seconds since everything was ready: the tower builds itself, and the land follows from its foot. */
const RISES = [0, 1.7] as const;
const SPREADS = [0.8, 2.8] as const;
/** When the points start to turn into the 3D model, and when all is done. */
export const TURNS = 1.6;
const ENDS = 2.8;
/** Further than anything reaches. */
export const EVERYTHING = 1e6;
/** The most a slow frame moves it on, so that a hitch never skips a part, and the longest it may take. */
const LONGEST_STEP = 0.1;
const PATIENCE = 6;

/** The first seconds: the tower builds itself out of points, in front of a view that stands still. */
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

  /** Moves on by a number of seconds. */
  step(passed: number) {
    this.real += passed;
    this.at += Math.min(passed, LONGEST_STEP);
    if (this.real > PATIENCE) this.finish();
  }

  /** Skips to the end. */
  finish() { this.at = ENDS; }
}
