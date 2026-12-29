import { MathUtils, PerspectiveCamera, Quaternion, Spherical, Vector2, Vector3 } from 'three';

/** How closely the view follows the hand, in milliseconds. */
const FOLLOW_MS = 75;
/** How long a flick keeps going. */
const FLICK_MS = 110;
/** How quickly the tower comes back to the middle once a view off to its side is moved. */
const CENTRE_MS = 260;
/** Metres from the tower's centre line. Closer than this and the view is inside the steel. */
const NEAREST = 7;
/** The view stays this far above the ground, in metres. */
const LOWEST = 1.5;
/** Further out than this, it also stays above the trees and roofs: this much higher per metre. */
const CLEAR_FROM = 25;
const CLEAR = 0.25;
/** Within this many metres of the centre line, the pointer is on the tower. */
const ON_TOWER = 9;
/** How much of the tower's height the view holds when it starts to centre on the whole tower, and when it has. */
const PART = 0.72;
const WHOLE = 1.3;
/** Pixels. A pointer that has moved less than this since the view went out has not chosen a new spot. */
const SAME_SPOT = 6;

/** Where the view is: how high up the tower it aims, and where it stands around that spot. */
interface Stand { aim: number; radius: number; turn: number; tilt: number }

/**
 * Where the person wants the view. `spot` is the height they look at. It stays put while they zoom
 * out and in again. Far out, where the whole tower fits, the view centres on `whole` instead.
 */
interface Wish { spot: number; whole: number; radius: number; turn: number; tilt: number }

interface Events { onGrab(): void }

/**
 * Moves the camera round the tower. It always turns about the tower's own centre line, so turning
 * never changes how far away the tower is, and zooming never loses it.
 *
 * Drag turns. Scrolling or pinching zooms: in towards the height under the pointer, and out from the
 * middle, so that zooming out never leaves what the person was looking at. Dragging with the right
 * button, with shift, or with two fingers moves up and down the tower.
 */
export class Rig {
  private readonly camera: PerspectiveCamera;
  private readonly center: Vector3;
  private readonly height: number;
  private readonly farthest: number;
  private readonly now: Stand;
  private readonly wish: Wish;
  /** How the camera is turned away from the centre line, as it is where a photo was taken. */
  private readonly aside = new Quaternion();

  constructor(camera: PerspectiveCamera, center: Vector3, height: number, farthest: number) {
    this.camera = camera;
    this.center = center;
    this.height = height;
    this.farthest = farthest;
    this.now = { aim: height / 2, radius: height, turn: 0, tilt: 1 };
    this.wish = { spot: height / 2, whole: height / 2, radius: height, turn: 0, tilt: 1 };
  }

  /** Metres from the camera to the spot on the centre line that it turns about. */
  get distance() { return this.now.radius; }

  /** Carries on from wherever the camera is now, without a jump. */
  adopt() {
    const { camera, center, height } = this;
    const aim = this.heightAlong(camera.position, camera.getWorldDirection(new Vector3())).height;
    const pivot = new Vector3(center.x, center.y + MathUtils.clamp(aim, 0, height), center.z);
    const from = new Spherical().setFromVector3(camera.position.clone().sub(pivot));
    const stand = { aim: pivot.y - center.y, radius: from.radius, turn: from.theta, tilt: from.phi };
    Object.assign(this.now, stand);
    const { aim: spot, ...rest } = stand;
    Object.assign(this.wish, rest, { spot, whole: this.far(stand.radius) ? spot : height / 2 });
    const turned = camera.quaternion.clone();
    camera.lookAt(pivot);
    this.aside.copy(camera.quaternion).invert().multiply(turned);
    camera.quaternion.copy(turned);
  }

  /** Moves the camera on by `passed` milliseconds. */
  step(passed: number) {
    const { now } = this;
    const goal = this.goal();
    const near = 1 - Math.exp(-passed / FOLLOW_MS);
    let left = false;
    for (const key of ['aim', 'radius', 'turn', 'tilt'] as const) {
      const gap = goal[key] - now[key];
      const small = key === 'turn' || key === 'tilt' ? 1e-5 : now.radius * 1e-5;
      now[key] = Math.abs(gap) < small ? goal[key] : now[key] + gap * near;
      if (now[key] !== goal[key]) left = true;
    }
    if (!left) return;
    this.limit(now);
    this.aside.slerp(new Quaternion(), 1 - Math.exp(-passed / CENTRE_MS));
    this.place(this.camera, now);
    this.camera.quaternion.multiply(this.aside);
  }

  turn(across: number, down: number) {
    this.wish.turn -= across;
    this.wish.tilt = this.limit({ ...this.goal(), tilt: this.goal().tilt - down }).tilt;
  }

  /** Moves up the tower by a number of metres. */
  climb(metres: number) {
    const { wish, height } = this;
    const aim = this.goal().aim;
    const by = MathUtils.clamp(aim + metres, 0, height) - aim;
    wish.spot = MathUtils.clamp(wish.spot + by, 0, height);
    if (this.far(wish.radius)) wish.whole += by;
  }

  /**
   * Multiplies the distance. Coming closer heads for the height that `at` points to, given as -1 to
   * 1 across the canvas. Going out, or without `at`, the view keeps its spot.
   */
  zoom(by: number, at: Vector2 | null) {
    const { wish, height } = this;
    const before = this.goal();
    const under = by < 1 && at ? this.under(at, before) : null;
    wish.radius = MathUtils.clamp(wish.radius * by, NEAREST, this.farthest);
    if (!this.far(wish.radius)) wish.whole = height / 2;
    // What the person had moved to from far out gives way to the whole tower again.
    else if (by > 1) wish.whole = height / 2 + (wish.whole - height / 2) * (before.radius / wish.radius) ** 4;
    if (!under || under.apart >= ON_TOWER) return;
    // The height under the pointer stays under it, or gets there once the spot leads the view.
    const until = Math.min(wish.radius, this.radiusAt(PART));
    wish.spot = MathUtils.clamp(under.height + (before.aim - under.height) * until / before.radius, 0, height);
  }

  /** Goes to a height on the tower, and closer by a share of the distance. */
  approach(height: number, by: number) {
    const { wish } = this;
    wish.radius = MathUtils.clamp(wish.radius * by, NEAREST, this.farthest);
    wish.spot = MathUtils.clamp(height, 0, this.height);
    wish.whole = this.far(wish.radius) ? wish.spot : this.height / 2;
  }

  /** The distance at which the view holds a share of the tower's height. */
  private radiusAt(share: number) {
    return share * this.height / 2 / Math.tan(MathUtils.degToRad(this.camera.fov) / 2);
  }

  /** How far the view has turned from the spot to the whole tower at a distance: 0 to 1. */
  private far(radius: number) {
    return MathUtils.smoothstep(Math.log(radius), Math.log(this.radiusAt(PART)), Math.log(this.radiusAt(WHOLE)));
  }

  private aimOf({ spot, whole, radius }: Wish) { return MathUtils.lerp(spot, whole, this.far(radius)); }

  /** Where the view is heading. */
  private goal(): Stand {
    const { radius, turn, tilt } = this.wish;
    return this.limit({ aim: this.aimOf(this.wish), radius, turn, tilt });
  }

  /** The height a point of the canvas shows once the view has reached `stand`. */
  private under(at: Vector2, stand: Stand) {
    const camera = this.camera.clone();
    this.place(camera, stand);
    camera.updateMatrixWorld();
    const direction = new Vector3(at.x, at.y, 0.5).unproject(camera).sub(camera.position).normalize();
    return this.heightAlong(camera.position, direction);
  }

  private place(camera: PerspectiveCamera, { aim, radius, turn, tilt }: Stand) {
    const pivot = new Vector3(this.center.x, this.center.y + aim, this.center.z);
    camera.position.setFromSphericalCoords(radius, tilt, turn).add(pivot);
    camera.lookAt(pivot);
  }

  /** How high up the centre line a line of sight passes it, and how far from it. */
  heightAlong(origin: Vector3, direction: Vector3): { height: number; apart: number } {
    const across = origin.clone().sub(this.center);
    const flat = direction.x ** 2 + direction.z ** 2;
    const t = flat < 1e-6 ? 0 : Math.max(-(across.x * direction.x + across.z * direction.z) / flat, 0);
    return {
      height: across.y + direction.y * t,
      apart: Math.hypot(across.x + direction.x * t, across.z + direction.z * t),
    };
  }

  private limit(stand: Stand): Stand {
    stand.aim = MathUtils.clamp(stand.aim, 0, this.height);
    stand.radius = MathUtils.clamp(stand.radius, NEAREST, this.farthest);
    const floor = LOWEST + Math.max(stand.radius - CLEAR_FROM, 0) * CLEAR;
    const lowest = Math.acos(MathUtils.clamp((floor - stand.aim) / stand.radius, -1, 1));
    stand.tilt = MathUtils.clamp(stand.tilt, 0.12, Math.min(lowest, Math.PI * 0.8));
    return stand;
  }

  /** Lets the pointer, the wheel and touch move the view. */
  listen(canvas: HTMLCanvasElement, events: Events) {
    const pointers = new Map<number, Vector2>();
    let speed = new Vector2();
    let last = 0;
    let apart = 0;
    /** Where the pointer was when the view last went out. Zooming in from there goes back. */
    let wentOut: Vector2 | null = null;
    const place = (x: number, y: number) => {
      const box = canvas.getBoundingClientRect();
      return new Vector2((x - box.left) / box.width * 2 - 1, 1 - (y - box.top) / box.height * 2);
    };
    const perPixel = () => 2 / this.camera.projectionMatrix.elements[5]!
      * this.goal().radius / canvas.clientHeight;
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return a && b ? a.distanceTo(b) : 0;
    };
    canvas.addEventListener('pointerdown', (event) => {
      canvas.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, new Vector2(event.clientX, event.clientY));
      apart = spread();
      speed = new Vector2();
      last = event.timeStamp;
    });
    canvas.addEventListener('pointermove', (event) => {
      const before = pointers.get(event.pointerId);
      if (!before) return;
      const moved = new Vector2(event.clientX, event.clientY).sub(before);
      if (!moved.x && !moved.y) return;
      before.add(moved);
      events.onGrab();
      // One stage height turns the view half way round, at any window size.
      const turned = moved.clone().multiplyScalar(Math.PI / canvas.clientHeight);
      if (pointers.size > 1) {
        const next = spread();
        const middle = [...pointers.values()].reduce((sum, p) => sum.add(p), new Vector2())
          .divideScalar(pointers.size);
        if (apart && next) this.zoom(apart / next, place(middle.x, middle.y));
        apart = next;
        this.climb(moved.y / pointers.size * perPixel());
      } else if (event.buttons & 2 || event.shiftKey || event.metaKey || event.ctrlKey) {
        this.climb(moved.y * perPixel());
        this.turn(turned.x, 0);
      } else {
        this.turn(turned.x, turned.y);
        const passed = Math.max(event.timeStamp - last, 1);
        speed.lerp(turned.divideScalar(passed), 0.4);
      }
      last = event.timeStamp;
    });
    const drop = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return;
      apart = spread();
      if (!pointers.size && event.timeStamp - last < 40) this.turn(speed.x * FLICK_MS, speed.y * FLICK_MS);
    };
    canvas.addEventListener('pointerup', drop);
    canvas.addEventListener('pointercancel', drop);
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      events.onGrab();
      const lines = event.deltaMode === 1 ? 16 : 1;
      const delta = MathUtils.clamp(event.deltaY * lines, -120, 120);
      const pointer = new Vector2(event.clientX, event.clientY);
      if (delta > 0) wentOut = pointer;
      else if (wentOut && wentOut.distanceTo(pointer) > SAME_SPOT) wentOut = null;
      this.zoom(Math.exp(delta * (event.ctrlKey ? 0.009 : 0.0022)), wentOut ? null : place(event.clientX, event.clientY));
    }, { passive: false });
  }
}
