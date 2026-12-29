import { MathUtils, Vector3 } from 'three';

/** Seconds the drone takes to fly it all over again, at least. A slow connection takes longer. */
const FLOWN = 1.4;
/** Seconds since everything had arrived. */
const RISES = [0.2, 2.6] as const;
const CLIMBS = [0.35, 2.75] as const;
const CLOSES = [0, 1.3] as const;
const LEAVES = [2.1, 5] as const;
const SPREADS = [1.9, 4.5] as const;
const FADES = [1, 2.8] as const;
const SLIDES = [2.5, 4.1] as const;
/** When the points start to turn into the 3D model, when the page comes in, and when all is done. */
export const TURNS = 1.7;
export const ARRIVES = 3.6;
const ENDS = 5;
/** Further than anything reaches. */
export const EVERYTHING = 1e6;
/** A person who takes hold of the view has seen enough. */
const HURRY = 2.2;
/** Radians round the tower, from the first frame to the last, and per second while it loads. */
const ROUND = 2.5;
const DRIFT = 0.05;
/** A slow computer sees fewer frames, not a slow opening. This is the most it can fall behind. */
const LONGEST_STEP = 0.1;
const PATIENCE = 12;

/** Around the tower's centre line: the angle, metres out, and the heights of the eye and of what it looks at. */
interface Spot { turn: number; out: number; eye: number; aim: number }

/** Where a time lies between two others, with a soft start and end. */
const between = (at: number, [from, to]: readonly [number, number]) => MathUtils.smootherstep(at, from, to);
const mix = (a: Spot, b: Spot, share: number): Spot => ({
  turn: MathUtils.lerp(a.turn, b.turn, share),
  out: MathUtils.lerp(a.out, b.out, share),
  eye: MathUtils.lerp(a.eye, b.eye, share),
  aim: MathUtils.lerp(a.aim, b.aim, share),
});

/**
 * The first seconds, as one shot. While the tower loads, the drone's flights draw themselves around
 * the place where it will stand. Then its points rise and the view climbs along with them. From the
 * top it draws back to show the land and the page, while the points turn into the 3D model.
 */
export class Opening {
  /** Seconds since everything had arrived. Below 0 it has not. */
  at = -1;
  /** How much of the flights is drawn, from 0 to 1. */
  flown = 0;
  /** The person has taken the view. */
  held = false;
  private waited = 0;
  private real = 0;
  private readonly height: number;
  private readonly farthest: number;

  /** `farthest` is how far out the land reaches, in metres. */
  constructor(height: number, farthest = 300) {
    this.height = height;
    this.farthest = farthest;
  }

  get done() { return this.at >= ENDS; }
  /** How far the page has come in, from 0 to 1. The view moves over to make room for it. */
  get slid() { return between(this.at, SLIDES); }
  /** How bright the flights are. */
  get trace() { return 1 - between(this.at, FADES); }
  /** The height in metres up to which the tower stands. */
  get risen() { return this.done ? EVERYTHING : between(this.at, RISES) * (this.height * 1.22 + 4); }
  /** How far out from its foot the land has come, in metres. */
  get spread() {
    if (this.done) return EVERYTHING;
    const share = MathUtils.clamp((this.at - SPREADS[0]) / (SPREADS[1] - SPREADS[0]), 0, 1);
    return share ** 1.8 * this.farthest * 1.35;
  }

  /** Moves on by a number of seconds. `share` is how much has loaded, `ready` that all of it has. */
  step(passed: number, share: number, ready: boolean) {
    const by = Math.min(passed, LONGEST_STEP);
    this.waited += by;
    if (this.at < 0) {
      this.flown = Math.min(this.flown + by / FLOWN, ready ? 1 : share);
      if (ready && this.flown === 1) this.at = 0;
      return;
    }
    this.real += passed;
    this.at += this.held ? by * HURRY : by;
    if (this.real > PATIENCE) this.finish();
  }

  /** Skips to the end. */
  finish() {
    this.flown = 1;
    this.at = ENDS;
  }

  /** Where the view is now, on its way to `last`. */
  view(last: { eye: Vector3; aim: Vector3 }, center: Vector3): { eye: Vector3; aim: Vector3 } {
    const { height, at } = this;
    const [x, z] = [last.eye.x - center.x, last.eye.z - center.z];
    const end: Spot = { turn: Math.atan2(z, x), out: Math.hypot(x, z), eye: last.eye.y, aim: last.aim.y };
    const drifted = Math.min(this.waited * DRIFT, ROUND * 0.5);
    const turn = end.turn - (ROUND - drifted) * (1 - between(at, [0, ENDS]));
    // From low down and far out, where the flights stand overhead.
    const start: Spot = { turn, out: height * 1.45, eye: height * 0.1, aim: height * 0.62 };
    const up = between(at, CLIMBS);
    const eye = height * (0.08 + up * 0.86);
    const climb: Spot = { turn, out: height * 0.46, eye, aim: eye + height * (0.1 - up * 0.1) };
    const spot = mix(mix(start, climb, between(at, CLOSES)), { ...end, turn }, between(at, LEAVES));
    return {
      eye: new Vector3(center.x + Math.cos(spot.turn) * spot.out, spot.eye, center.z + Math.sin(spot.turn) * spot.out),
      aim: new Vector3(center.x, spot.aim, center.z),
    };
  }
}
