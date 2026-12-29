import { MathUtils, Matrix4, PerspectiveCamera, Quaternion, Raycaster, Scene, Vector2, Vector3, WebGLRenderer } from 'three';
import type { Photo, Tower } from '../data/poses.ts';
import type { Scan } from '../data/scan.ts';
import type { View } from '../match/picker.ts';
import type { Solid } from '../match/solid.ts';
import { nearestAround } from '../match/nearest.ts';
import { spotsIn } from '../match/spots.ts';
import { findTarget } from '../match/target.ts';
import { Captures } from './captures.ts';
import { CloudView } from './cloud.ts';
import { Opening, ARRIVES, EVERYTHING, TURNS } from './opening.ts';
import { Trace } from './trace.ts';
import { aimPoint, fittedFov, flightPath } from './framing.ts';
import { DAYLIGHT, lampOf, makeLight, makeLook, type Light, type Look } from './look.ts';
import { loadMesh, type Model } from './mesh.ts';
import { Pipeline, type Shift } from './pipeline.ts';
import { Rig } from './rig.ts';
import { Sweep } from './sweep.ts';

const SETTLE_MS = 150;
/** How long a flight takes: at least this, and more for every metre. */
const FLIGHT_MS = 950;
const FLIGHT_PER_METRE = 13;
const LAMP_MS = 450;
const LONGEST_FLIGHT = 2100;
/** How closely the view follows the drone along a flight. */
const FOLLOW_MS = 900;
/** How much what lies behind the tower softens. */
const LENS = 0.0034;
/** How quickly that comes and goes when a photo is laid over the view. */
const LENS_MS = 160;
/**
 * Pixels between neighbouring points, at least. A still view gets every point that could be seen.
 * A moving one gets fewer when the frames come slowly.
 */
const STILL = 0.6;
const FINEST = 1;
const COARSEST = 2;
/** A very large window is drawn a little less finely, so that it moves as smoothly as a small one. */
const MOST_PIXELS = 7e6;
/** Lower than this, in metres, is the ground and what stands on it. */
const LOWEST_SPOT = 1;
/** How much of a frame may go into getting a model ready before it is asked for. */
const PREPARE_MS = 5;
/** How close to a point a click has to be. */
const CLICK_PIXELS = 5;
/** Frames drawn before the opening moves on, while millions of points go to the graphics card. */
const WARM_UP = 3;
/** The vertical field of view the opening starts with, in degrees. */
const OPENING_FOV = 46;
/** How much slower than usual the points turn into the model in the opening. */
const OPENING_PACE = 0.55;
/** How long the colours take to gather on the first photo. */
const FIRST_LAMP_MS = 1100;
/** Slower than this and moving views are drawn with fewer points. */
const SLOW_FRAME_MS = 24;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** On a phone, or where data is dear. */
const lightly = () => matchMedia('(pointer: coarse) and (max-width: 64rem)').matches
  || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;

interface Events {
  /** The view has moved. `target` is what it looks at, or null when it faces away. */
  onMove(view: View, target: Vector3 | null): void;
  /** The view has stopped moving. */
  onSettle(view: View, target: Vector3 | null): void;
  /** The person has started to move the view. */
  onGrab(): void;
  /** A photo in the capture layer was double-clicked. */
  onOpen(photo: Photo): void;
  onHover(photo: Photo | null, x: number, y: number): void;
  /** A point of the scene was clicked while measuring. */
  onPoint(point: Vector3): void;
  /**
   * The scene is appearing: how much of the flights, how many points, and how much of the tower's
   * height can be seen, each from 0 to 1.
   */
  onAppear(flown: number, points: number, height: number): void;
  /** The scene is there. The page can come in. */
  onArrive(): void;
  /** The 3D model was asked for and is still on its way, or it has come. */
  onWait(waiting: boolean): void;
}

export class Viewer {
  /** Fills the window. */
  private readonly canvas: HTMLCanvasElement;
  /** The part of the window that nothing covers. The view is centred on it. */
  private readonly stage: HTMLElement;
  private readonly tower: Tower;
  private readonly events: Events;
  private readonly renderer: WebGLRenderer;
  private readonly pipeline: Pipeline;
  private readonly scene = new Scene();
  private readonly over = new Scene();
  private readonly camera = new PerspectiveCamera(46, 1, 0.3, 1500);
  private readonly rig: Rig;
  private cloud: CloudView | null = null;
  private solid: Solid | null = null;
  /** Places spread over the tower, to tell what a view shows of it. */
  private cells: Vector3[] = [];
  /** Clicks pick points instead of moving the view. */
  measuring = false;
  private readonly look: Look;
  private readonly light: Light;
  private readonly captures: Captures;
  /** The photo whose frame the stage is sized to hold. */
  private framed: Photo;
  private lamp: Photo | null = null;
  private lampSince = 0;
  private lampLength = FIRST_LAMP_MS;
  private coarse = 1.5;
  private readonly finest: number;
  /** The first seconds, until they are over. */
  private opening: Opening | null;
  private readonly trace: Trace;
  private loaded = 0;
  private arrived = false;
  private frames = 0;
  private dirty = true;
  private settled = false;
  private movedAt = 0;
  private lastTick = 0;
  private readonly lastEye = new Vector3();
  private readonly lastTurn = new Quaternion();
  private lens = LENS;
  private sharp = false;
  private flight: ((now: number) => void) | null = null;
  /** Where the drone is along a flight being played, and whether the view goes with it. */
  private ride: { eye: Vector3; aim: Vector3; follow: boolean; ending?: boolean } | null = null;
  /** The 3D model: where it comes from, and what has become of it. */
  private readonly solidModel: { url: string; coming?: Promise<void>; failed?: boolean; model?: Model } | null;
  /** What is left to do before a model can be drawn without a hitch. */
  private preparing: { step: () => boolean; done: () => void } | null = null;
  private readonly sweep: Sweep;
  /** The share of the tower to draw as the model. */
  private wanted = 0;
  private waiting = false;
  /** The points and the model are changing places. */
  private changing = false;

  constructor(canvas: HTMLCanvasElement, stage: HTMLElement, tower: Tower, events: Events) {
    this.canvas = canvas;
    this.stage = stage;
    this.tower = tower;
    this.events = events;
    this.framed = tower.photos[0]!;
    const light = lightly();
    this.renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.light = makeLight();
    this.pipeline = new Pipeline(this.renderer, this.light);

    this.look = makeLook(tower.center, tower.height);
    this.finest = light ? 1.4 : FINEST;
    this.sweep = new Sweep(tower.height);
    const { clean, mesh } = tower.model ?? {};
    // The clean model, or the one scanned from the photos for a tower without it.
    this.solidModel = clean || mesh ? { url: (clean ?? mesh)! } : null;
    this.captures = new Captures(tower, this.pipeline, () => { this.dirty = true; });
    this.trace = new Trace(tower.photos, this.pipeline);
    this.over.add(this.captures.group, this.trace.group);
    this.opening = new Opening(tower.height);

    this.rig = new Rig(this.camera, tower.center, tower.height, tower.height * 3.2);
    this.rig.listen(canvas, { onGrab: () => this.grab() });

    const sizes = new ResizeObserver(() => this.resize());
    sizes.observe(stage);
    sizes.observe(canvas);
    this.resize();
    this.listenToPointer(canvas);
    this.renderer.setAnimationLoop((now) => this.tick(now));
  }

  /** How much of the tower has come in, from 0 to 1. The opening keeps pace with it. */
  setLoaded(share: number) { this.loaded = share; }

  /** Stops drawing, for when the tower could not be loaded. */
  stop() { this.renderer.setAnimationLoop(null); }

  /** Puts the points in, which the opening has been waiting for. */
  enter(scan: Scan) {
    this.light.fade.value.set(...scan.fade);
    this.cloud = new CloudView(scan, this.look, this.renderer);
    // A phone fetches only what it looks at, and draws a few points fewer.
    this.cloud.eager = !lightly();
    this.solid = scan.solid;
    this.cells = scan.solid.towerCells(LOWEST_SPOT);
    this.scene.add(this.cloud.group);
    this.frames = 0;
    this.dirty = true;
    if (this.wanted) this.fetchModel();
  }

  /** The view that the opening ends with, and what it looks at. */
  get last(): [View, Vector3 | null] {
    const { eye, aim } = this.rest();
    const camera = new PerspectiveCamera();
    camera.position.copy(eye);
    camera.lookAt(aim);
    return this.seen(camera);
  }

  /** What of the tower a view shows. */
  readonly spots = (view: View) => spotsIn(view, this.cells, this.tower.center);

  /** Where a point falls in the window, or null when it is behind the view. */
  readonly project = (point: Vector3) => {
    const at = point.clone().project(this.camera);
    if (at.z > 1) return null;
    const box = this.canvas.getBoundingClientRect();
    return { x: box.left + (at.x + 1) / 2 * box.width, y: box.top + (1 - at.y) / 2 * box.height };
  };

  get pointCount() { return this.cloud?.count ?? 0; }

  showCaptures(visible: boolean) {
    this.captures.setVisible(visible);
    if (!visible) this.events.onHover(null, 0, 0);
  }

  /** Picks out one photo in the capture layer. */
  hoverPhoto(photo: Photo | null) { this.captures.hover(photo); }

  /** Marks the photo in the capture layer, and lights what it shows. Without one, all is lit. */
  markPhoto(photo: Photo | null) {
    this.captures.mark(photo);
    if (this.opening && !this.arrived) return;
    if ((this.ride && !this.ride.ending) || (photo === this.lamp && this.lampSince)) return;
    this.lamp = photo;
    const { lampFrom, lampTo, lampMix } = this.light;
    lampFrom.value.copy(lampTo.value);
    lampTo.value.copy(photo ? lampOf(photo) : DAYLIGHT);
    lampMix.value = 0;
    this.lampLength = this.lampSince ? LAMP_MS : FIRST_LAMP_MS;
    this.lampSince = performance.now();
  }

  /** Keeps everything sharp, to compare the scene with a photo. */
  setSharp(sharp: boolean) {
    this.sharp = sharp;
  }

  /**
   * Draws a share of the tower as a 3D model, from the ground up, and the rest as points. The change
   * waits for the model.
   */
  setModel(share: number) {
    this.wanted = share;
    if (share && this.cloud) this.fetchModel();
  }

  /** Loads the model, if that has not been done, so that it is there when it is asked for. */
  fetchModel() {
    const own = this.solidModel;
    if (!own || own.coming) return;
    own.failed = false;
    own.coming = this.loadModel(own.url).catch((error: Error) => {
      console.warn(`The 3D model could not be loaded. ${error.message}`);
      own.failed = true;
      delete own.coming;                                   // asking for it again tries again
    });
  }

  private async loadModel(url: string) {
    const model = await loadMesh(url, this.look, this.tower.model?.clean !== undefined);
    const step = await this.pipeline.prepare(model.scene, this.camera);
    await new Promise<void>((done) => { this.preparing = { step, done }; });
    model.scene.visible = false;
    this.scene.add(model.scene);
    this.look.modelReach.value = model.reach;
    this.solidModel!.model = model;
  }

  /**
   * Puts the drone between two photos of a flight. Its light sweeps over the scene, and the view
   * follows from further out until the person takes hold of it.
   */
  rideTo(at: number) {
    const { photos } = this.tower;
    const from = photos[Math.floor(at)]!;
    const to = photos[Math.min(Math.ceil(at), photos.length - 1)]!;
    const t = from.flight === to.flight ? at - Math.floor(at) : 0;
    const now: Photo = {
      ...from,
      position: from.position.clone().lerp(to.position, t),
      quaternion: new Quaternion().slerpQuaternions(from.quaternion, to.quaternion, t),
    };
    this.takeOver();
    this.light.lampTo.value.copy(lampOf(now));
    this.light.lampMix.value = 1;
    this.dirty = true;

    const { center, height } = this.tower;
    const aim = aimPoint(now, center, height);
    const out = now.position.clone().sub(center).setY(0);
    const side = new Vector3(-out.z, 0, out.x).normalize();
    const eye = now.position.clone()
      .add(out.setLength(26)).addScaledVector(side, 16).add(new Vector3(0, 9, 0));
    this.flight = null;
    this.ride = { eye, aim, follow: this.ride?.follow ?? true };
  }

  /** The drone stops. The view glides on to where it was heading, unless the person holds it. */
  endRide() {
    if (this.ride?.follow) this.ride.ending = true;
    else this.ride = null;
    this.lamp = null;
  }

  /** 1 leaves everything outside the photo grey, 0 shows every colour. */
  setLampStrength(strength: number) {
    this.light.lampStrength.value = strength;
    this.dirty = true;
  }

  /** Moves the view to where the photo was taken, looking the same way. */
  flyTo(photo: Photo) {
    const { center, height } = this.tower;
    this.takeOver();
    this.framed = photo;
    this.fly(photo.position, aimPoint(photo, center, height));
  }

  /** Hands the view to the person, wherever it is. */
  private grab() {
    if ((this.opening && !this.opening.held) || this.flight || this.ride?.follow) this.rig.adopt();
    this.takeOver();
    this.flight = null;
    if (this.ride?.ending) this.ride = null;
    if (this.ride) this.ride.follow = false;
    this.events.onGrab();
  }

  /** The rest of the opening goes on without the camera. */
  private takeOver() { if (this.opening) this.opening.held = true; }

  /** Closes in on a height of the tower, from the side the view is on now. */
  lookAt(point: Vector3) {
    this.grab();
    this.rig.approach(point.y - this.tower.center.y, 0.55);
  }

  private fly(to: Vector3, toAim: Vector3) {
    const from = this.camera.position.clone();
    const fromAim = this.camera.getWorldDirection(new Vector3())
      .multiplyScalar(this.rig.distance).add(from);
    const aim = new Vector3();
    const path = flightPath(from, to, this.tower.center);
    const fromFov = this.camera.fov;
    if (this.ride?.ending) this.ride = null;
    const duration = calm() ? 0
      : Math.min(FLIGHT_MS + from.distanceTo(to) * FLIGHT_PER_METRE, LONGEST_FLIGHT);
    let start = 0;
    this.flight = (now) => {
      start ||= now;
      const t = duration ? MathUtils.clamp((now - start) / duration, 0, 1) : 1;
      const eased = MathUtils.smootherstep(1 - (1 - t) ** 1.7, 0, 1);  // off quickly, and a long glide in
      this.camera.position.copy(path(eased));
      this.camera.lookAt(aim.lerpVectors(fromAim, toAim, eased));
      this.camera.fov = MathUtils.lerp(fromFov, MathUtils.radToDeg(this.fov()), eased);
      this.camera.updateProjectionMatrix();
      if (t < 1) return;
      this.flight = null;
      this.rig.adopt();
    };
  }

  /** Where the opening leaves the view: the whole tower fills the stage. */
  private rest() {
    const { center, height } = this.tower;
    const aim = center.clone().setY(height * 0.5);
    const away = height / 2 / Math.tan(this.fov() / 2) * 1.3;
    return { eye: aim.clone().add(new Vector3(0.62, 0.45, 1).setLength(away)), aim };
  }

  /** One frame of the opening. */
  private open(opening: Opening, passed: number) {
    const { look, trace, camera, tower: { center, height }, cloud } = this;
    opening.step(passed / 1000, this.loaded, cloud !== null);
    if (calm() && cloud) opening.finish();
    look.risen.value = opening.risen;
    look.spread.value = opening.spread;
    trace.draw(opening.flown);
    trace.bright.value = opening.trace;
    trace.ratio.value = this.renderer.getPixelRatio();
    trace.group.visible = opening.trace > 0;
    if (!opening.held && !this.flight) {
      const { eye, aim } = opening.view(this.rest(), center);
      camera.position.copy(eye);
      camera.lookAt(aim);
    }
    this.frame(MathUtils.lerp(MathUtils.degToRad(OPENING_FOV), this.fov(), opening.slid));
    this.dirty = true;

    const up = Math.min(opening.risen / height, 1);
    const out = Math.min(opening.spread / this.light.fade.value.y, 1);
    const count = this.pointCount && cloud!.countOf('tower') / this.pointCount;
    this.events.onAppear(opening.flown, up * count + out ** 2 * (1 - count), up);
    if (opening.at >= ARRIVES && !this.arrived) {
      this.arrived = true;
      this.events.onArrive();
    }
    if (!opening.done) return;
    this.opening = null;
    look.risen.value = look.spread.value = EVERYTHING;
    trace.dispose();
    if (!opening.held && !this.flight) this.rig.adopt();
  }

  /** Sets the shape of the view, with a field of view in radians. */
  private frame(fov: number) {
    const { width, height } = this.box();
    this.camera.aspect = width / height;
    this.camera.fov = MathUtils.radToDeg(fov);
    this.shift(0, 0);
  }

  /** The part of the canvas that the view is centred on: all of it at first, the stage once the page is in. */
  private box() {
    const [stage, whole] = [this.stage.getBoundingClientRect(), this.canvas.getBoundingClientRect()];
    const slid = this.opening?.slid ?? 1;
    const { lerp } = MathUtils;
    return {
      left: lerp(whole.left, stage.left, slid), top: lerp(whole.top, stage.top, slid),
      width: lerp(whole.width, stage.width, slid), height: lerp(whole.height, stage.height, slid), whole,
    };
  }

  /** The vertical field of view, in radians, that holds the whole framed photo. */
  private fov() {
    const { clientWidth, clientHeight } = this.stage;
    return fittedFov(this.framed.vfov, this.framed.aspect, clientWidth / clientHeight);
  }

  private tick(now: number) {
    const passed = now - this.lastTick;
    this.lastTick = now;
    // The first frames send millions of points to the graphics card. The opening waits for them.
    const warm = this.frames++ >= WARM_UP;
    if (warm && this.opening) this.open(this.opening, passed);
    this.flight?.(now);
    if (this.ride?.follow) {
      const near = 1 - Math.exp(-passed / FOLLOW_MS);
      // Swings round the tower, and stays turned to it however far there is to go.
      const { eye, aim } = this.ride;
      const facing = () => new Quaternion().setFromRotationMatrix(
        new Matrix4().lookAt(this.camera.position, aim, this.camera.up));
      const aside = facing().invert().multiply(this.camera.quaternion).slerp(new Quaternion(), near);
      this.camera.position.copy(flightPath(this.camera.position, eye, this.tower.center)(near));
      this.camera.quaternion.copy(facing()).multiply(aside);
    } else if (!this.flight && (!this.opening || this.opening.held)) {
      this.rig.step(Math.min(passed, 100));
    }
    this.camera.updateMatrixWorld();
    const { position } = this.camera;
    const moved = position.distanceTo(this.lastEye) + this.camera.quaternion.angleTo(this.lastTurn) * this.rig.distance;
    if (moved > 0) {
      this.lastEye.copy(position);
      this.captures.hideNear(position);
      this.dirty = true;
    }
    this.lastTurn.copy(this.camera.quaternion);
    this.animate(now, passed);
    // Ignore the last crawl of the easing, which nobody can see.
    if (this.flight || this.opening || moved > this.rig.distance * 5e-4) {
      this.movedAt = now;
      this.settled = false;
    }
    if (moved > 0 && this.arrived) this.events.onMove(...this.seen());
    if (!this.settled && now - this.movedAt > SETTLE_MS) {
      this.settled = true;
      const [view, target] = this.seen();
      this.events.onSettle(view, target);
    }

    if (this.settled && this.ride?.ending) {
      this.ride = null;
      this.rig.adopt();
    }

    const moving = !this.settled || this.changing;
    if (moving && passed < 500) {
      if (passed > SLOW_FRAME_MS) this.coarse = Math.min(this.coarse * 1.1, COARSEST);
      else if (passed < 13) this.coarse = Math.max(this.coarse * 0.98, this.finest);
    }
    if (this.dirty || this.pipeline.unfinished) {
      const ratio = this.renderer.getPixelRatio();
      const { camera, scene, over, shift, pipeline, dirty } = this;
      const perMetre = this.box().height * ratio / 2 / Math.tan(MathUtils.degToRad(camera.fov) / 2);
      this.cloud?.choose({ camera, perMetre, smallest: ratio, apart: moving ? this.coarse : STILL * this.finest });
      pipeline.blur(camera, this.tower.center, this.lens * perMetre);
      pipeline.render(scene, over, camera, !dirty, shift);
      this.dirty = false;
    }
  }

  /** Spends a small part of a frame on getting a model ready. Gives false once it is. */
  private prepareOn(): boolean {
    const until = performance.now() + PREPARE_MS;
    while (performance.now() < until) if (!this.preparing!.step()) return false;
    return true;
  }

  /** Steps the change between the points and the model, and gets the model before it is asked for. */
  private sweepModel(passed: number) {
    const { sweep, look, solidModel: own, opening } = this;
    // The opening shows the points first.
    const early = opening !== null && opening.at < TURNS;
    this.changing = sweep.step(early ? 0 : this.wanted, !!own?.model, opening ? passed * OPENING_PACE : passed, calm());
    if (this.changing) {
      look.modelFront.value = sweep.model;
      if (own?.model) own.model.scene.visible = sweep.used;
      this.dirty = true;
    }
    const needed = this.wanted > 0 && !!own && !own.model && !own.failed;
    const waiting = needed && this.arrived;
    if (waiting !== this.waiting) this.events.onWait(this.waiting = waiting);

    // Never while something moves, unless the person is waiting for it.
    if (this.preparing && (needed || (this.settled && !this.changing)) && !this.prepareOn()) {
      const { done } = this.preparing;
      this.preparing = null;
      done();
    }
    if (!opening && this.settled && this.cloud?.eager && !own?.failed) this.fetchModel();
  }

  /** Steps the change of lamp, and the change between points and model. */
  private animate(now: number, passed: number) {
    const lens = this.sharp ? 0 : LENS;
    if (this.lens !== lens) {
      this.lens += (lens - this.lens) * (1 - Math.exp(-passed / LENS_MS));
      if (Math.abs(this.lens - lens) < LENS * 0.01) this.lens = lens;
      this.dirty = true;
    }
    this.sweepModel(passed);
    if (this.captures.step(calm() ? Infinity : Math.min(passed, 100))) this.dirty = true;
    const { lampMix } = this.light;
    if (lampMix.value < 1) {
      lampMix.value = calm() ? 1 : MathUtils.smoothstep(now - this.lampSince, 0, this.lampLength);
      this.dirty = true;
    }
    if (this.cloud?.stream()) this.dirty = true;
  }

  private seen(camera = this.camera): [View, Vector3 | null] {
    const direction = camera.getWorldDirection(new Vector3());
    const { center, height } = this.tower;
    const { clientWidth, clientHeight } = this.stage;
    return [
      {
        position: camera.position.clone(), quaternion: camera.quaternion.clone(),
        vfov: this.fov(), aspect: clientWidth / clientHeight,
      },
      findTarget(camera.position, direction, this.solid, center, height)];
  }

  /** Centres the view on the stage, and moves the picture by a part of a pixel. */
  private readonly shift: Shift = (x, y) => {
    const box = this.box();
    const ratio = this.renderer.getPixelRatio();
    this.camera.setViewOffset(box.width, box.height,
      box.whole.left - box.left + x / ratio, box.whole.top - box.top + y / ratio, box.whole.width, box.whole.height);
  };

  private resize() {
    const { stage } = this;
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight || !stage.clientWidth || !stage.clientHeight) return;
    const ratio = Math.min(devicePixelRatio, 2, Math.sqrt((lightly() ? MOST_PIXELS / 4 : MOST_PIXELS) / clientWidth / clientHeight));
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.pipeline.setSize(clientWidth, clientHeight, ratio);
    this.frame(this.fov());
    this.dirty = true;
    this.settled = false;
  }

  /** The point that was clicked on, read from the picture, or null when there is nothing near it. */
  private pointUnder(x: number, y: number): Vector3 | null {
    const box = this.canvas.getBoundingClientRect();
    const { x: width, y: height } = this.pipeline.resolution.value;
    const at = new Vector2((x - box.left) / box.width * width, (1 - (y - box.top) / box.height) * height).floor();
    const reach = Math.round(CLICK_PIXELS * this.renderer.getPixelRatio());
    const { near, far } = this.camera;
    const hit = nearestAround(this.pipeline.depthsAround(at.x, at.y, reach), reach,
      (depth) => near * far / (far - depth * (far - near)));
    return hit && new Vector3(
      (at.x + hit.x + 0.5) / width * 2 - 1, (at.y + hit.y + 0.5) / height * 2 - 1, hit.depth * 2 - 1).unproject(this.camera);
  }

  private listenToPointer(canvas: HTMLCanvasElement) {
    const raycaster = new Raycaster();
    const aim = (event: MouseEvent) => {
      const box = canvas.getBoundingClientRect();
      raycaster.setFromCamera(new Vector2((event.clientX - box.left) / box.width * 2 - 1,
        1 - (event.clientY - box.top) / box.height * 2), this.camera);
      return raycaster;
    };
    const hover = (photo: Photo | null, event: PointerEvent) => {
      this.captures.hover(photo);
      canvas.style.cursor = photo ? 'pointer' : '';
      this.events.onHover(photo, event.clientX, event.clientY);
    };
    canvas.addEventListener('pointermove', (e) => hover(e.buttons ? null : this.captures.pick(aim(e)), e));
    canvas.addEventListener('pointerleave', (e) => hover(null, e));
    let [downX, downY] = [0, 0];
    canvas.addEventListener('pointerdown', (e) => { [downX, downY] = [e.clientX, e.clientY]; });
    canvas.addEventListener('click', (e) => {
      if (!this.measuring || Math.hypot(e.clientX - downX, e.clientY - downY) > 4) return;
      const point = this.pointUnder(e.clientX, e.clientY);
      if (point) this.events.onPoint(point);
    });
    canvas.addEventListener('dblclick', (e) => {
      const photo = this.captures.pick(aim(e));
      if (photo) {
        this.events.onOpen(photo);
        return;
      }
      const point = this.solid && findTarget(raycaster.ray.origin, raycaster.ray.direction, this.solid, this.tower.center, this.tower.height);
      if (point && !this.measuring) this.lookAt(point);
    });
  }
}
