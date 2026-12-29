/** Below everything, and above it, in metres past the foot and the top of the tower. */
const PAST = 12;
/** Metres over which one way of drawing thins out into the other. */
export const BAND = 3;
/** How long a change takes from the foot to the top, and how softly it starts and stops. */
const SWEEP_MS = 800;
const SOFT_MS = 110;
/** A frame that took longer than this counts as this long, so a slow one never swallows the change. */
const LONGEST_FRAME = 40;

/** One height that travels up or down the tower. 0 is the foot and 1 is the top. */
class Front {
  at = 0;
  private lead = 0;

  put(at: number) { this.at = this.lead = at; }

  /** Moves towards `goal`. Gives true while it is on its way. */
  step(goal: number, passed: number): boolean {
    if (this.at === goal) return false;
    const most = passed / SWEEP_MS;
    this.lead += Math.min(Math.max(goal - this.lead, -most), most);
    this.at += (this.lead - this.at) * (1 - Math.exp(-passed / SOFT_MS));
    if (this.lead === goal && Math.abs(this.at - goal) < 0.002) this.at = goal;
    return true;
  }
}

/**
 * The change between the points and the 3D model. It runs up or down the tower, and can turn round at
 * any moment. Below `model` the tower is the model and above it points.
 */
export class Sweep {
  private readonly front = new Front();
  private readonly height: number;

  constructor(height: number) { this.height = height; }

  /** The height of the change, in metres. */
  get model() { return this.front.at * (this.height + 2 * PAST) - PAST; }
  /** Whether any of the model shows. */
  get used() { return this.front.at > 0; }

  /** Moves on by `passed` milliseconds. A model that is not ready is waited for. Gives true for news. */
  step(share: number, ready: boolean, passed: number, calm = false): boolean {
    const { front } = this;
    if (share && !front.at && !ready) return false;
    if (!calm) return front.step(share, Math.min(passed, LONGEST_FRAME));
    const news = front.at !== share;
    front.put(share);
    return news;
  }
}
