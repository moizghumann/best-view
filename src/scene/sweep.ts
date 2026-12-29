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

/** What to draw the tower as: how much of it as a model, and which model. */
export interface Wanted { share: number; scanned: boolean }

/**
 * The change between the points, the clean model and the scanned one. Each change runs up or down
 * the tower, and can turn round at any moment. Below `model` the tower is a model and above it points.
 * Of the model, the part below `scan` is the scanned one and the rest the clean one.
 */
export class Sweep {
  private readonly models = new Front();
  private readonly scans = new Front();
  private readonly height: number;

  constructor(height: number) { this.height = height; }

  /** The two heights, in metres. */
  get model() { return this.metres(this.models.at); }
  get scan() { return this.metres(this.scans.at); }

  /** Which ways of drawing are in use. */
  get uses() {
    const [model, scan] = [this.models.at, this.scans.at];
    return { clean: model > 0 && scan < 1, scanned: model > 0 && scan > 0 };
  }

  /** Moves on by `passed` milliseconds. A model that is not ready is waited for. Gives true for news. */
  step({ share, scanned }: Wanted, ready: { clean: boolean; scanned: boolean }, passed: number, calm = false): boolean {
    const { models, scans } = this;
    const isReady = scanned ? ready.scanned : ready.clean;
    const goal = scanned ? 1 : 0;
    const time = calm ? Infinity : Math.min(passed, LONGEST_FRAME);
    let news = false;
    if (isReady && scans.at !== goal) {
      if (calm || !models.at) scans.put(goal);             // no model is in sight, so nothing has to change there
      else scans.step(goal, time);
      news = true;
    }
    if (share && !models.at && !isReady) return news;
    if (calm) {
      news ||= models.at !== share;
      models.put(share);
      return news;
    }
    return models.step(share, time) || news;
  }

  private metres(at: number) { return at * (this.height + 2 * PAST) - PAST; }
}
