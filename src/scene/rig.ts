import { MathUtils, PerspectiveCamera, Quaternion, Raycaster, Spherical, Vector2, Vector3 } from 'three';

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

/** Where the view is: how high up the tower it aims, and where it stands around that spot. */
interface Stand { aim: number; radius: number; turn: number; tilt: number }

interface Events { onGrab(): void }

/**
 * Moves the camera round the tower. It always turns about the tower's own centre line, so turning
 * never changes how far away the tower is, and zooming never loses it.
 *
 * Drag turns. Scrolling or pinching zooms, towards the height under the pointer. Dragging with the
 * right button, with shift, or with two fingers moves up and down the tower.
 */
export class Rig {
  private readonly camera: PerspectiveCamera;
  private readonly center: Vector3;
  private readonly height: number;
  private readonly farthest: number;
  private now: Stand;
  private goal: Stand;
  /** How the camera is turned away from the centre line, as it is where a photo was taken. */
  private readonly aside = new Quaternion();

  constructor(camera: PerspectiveCamera, center: Vector3, height: number, farthest: number) {
    this.camera = camera;
    this.center = center;
    this.height = height;
    this.farthest = farthest;
    this.now = { aim: height / 2, radius: height, turn: 0, tilt: 1 };
    this.goal = { ...this.now };
  }

  /** Metres from the camera to the spot on the centre line that it turns about. */
  get distance() { return this.now.radius; }

  /** Carries on from wherever the camera is now, without a jump. */
  adopt() {
    const { camera, center, height } = this;
    const aim = this.heightAlong(camera.position, camera.getWorldDirection(new Vector3())).height;
    const pivot = new Vector3(center.x, center.y + MathUtils.clamp(aim, 0, height), center.z);
    const from = new Spherical().setFromVector3(camera.position.clone().sub(pivot));
    this.now = { aim: pivot.y - center.y, radius: from.radius, turn: from.theta, tilt: from.phi };
    this.goal = { ...this.now };
    const turned = camera.quaternion.clone();
    camera.lookAt(pivot);
    this.aside.copy(camera.quaternion).invert().multiply(turned);
    camera.quaternion.copy(turned);
  }

  /** Moves the camera on by `passed` milliseconds. */
  step(passed: number) {
    const { now, goal } = this;
    this.limit(goal);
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
    const pivot = new Vector3(this.center.x, this.center.y + now.aim, this.center.z);
    this.camera.position.setFromSphericalCoords(now.radius, now.tilt, now.turn).add(pivot);
    this.camera.lookAt(pivot);
    this.camera.quaternion.multiply(this.aside);
  }

  turn(across: number, down: number) {
    this.goal.turn -= across;
    this.goal.tilt -= down;
  }

  /** Moves up the tower by a number of metres. */
  climb(metres: number) { this.goal.aim += metres; }

  /** Multiplies the distance. Coming closer heads for the spot on the tower that `towards` points at. */
  zoom(by: number, towards: { origin: Vector3; direction: Vector3 } | null) {
    const { goal } = this;
    const radius = MathUtils.clamp(goal.radius * by, NEAREST, this.farthest);
    const kept = radius / goal.radius;
    goal.radius = radius;
    if (kept > 1) {                                        // going out, the whole tower comes back into view
      goal.aim += (this.height * 0.5 - goal.aim) * Math.min((kept - 1) * 0.8, 1);
      return;
    }
    const under = towards && this.heightAlong(towards.origin, towards.direction);
    if (under && under.apart < ON_TOWER) goal.aim += (under.height - goal.aim) * (1 - kept);
  }

  /** Goes to a height on the tower, and closer by a share of the distance. */
  approach(height: number, by: number) {
    this.goal.aim = height;
    this.goal.radius *= by;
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

  private limit(stand: Stand) {
    stand.aim = MathUtils.clamp(stand.aim, 0, this.height);
    stand.radius = MathUtils.clamp(stand.radius, NEAREST, this.farthest);
    const floor = LOWEST + Math.max(stand.radius - CLEAR_FROM, 0) * CLEAR;
    const lowest = Math.acos(MathUtils.clamp((floor - stand.aim) / stand.radius, -1, 1));
    stand.tilt = MathUtils.clamp(stand.tilt, 0.12, Math.min(lowest, Math.PI * 0.8));
  }

  /** Lets the pointer, the wheel and touch move the view. */
  listen(canvas: HTMLCanvasElement, events: Events) {
    const pointers = new Map<number, Vector2>();
    const raycaster = new Raycaster();
    let speed = new Vector2();
    let last = 0;
    let apart = 0;
    const ray = (x: number, y: number) => {
      const box = canvas.getBoundingClientRect();
      raycaster.setFromCamera(new Vector2(
        (x - box.left) / box.width * 2 - 1, 1 - (y - box.top) / box.height * 2), this.camera);
      return raycaster.ray;
    };
    const perPixel = () => 2 * Math.tan(MathUtils.degToRad(this.camera.fov) / 2)
      * this.goal.radius / canvas.clientHeight;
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
        if (apart && next) this.zoom(apart / next, ray(middle.x, middle.y));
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
      this.zoom(Math.exp(delta * (event.ctrlKey ? 0.009 : 0.0022)), ray(event.clientX, event.clientY));
    }, { passive: false });
  }
}
