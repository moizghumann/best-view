import { MathUtils, Matrix4, PerspectiveCamera, Quaternion, Raycaster, Scene, Vector2, type Group, Vector3, WebGLRenderer, type WebGLRenderTarget } from 'three';
import type { Photo, Tower } from '../data/poses.ts';
import type { Scan } from '../data/scan.ts';
import type { View } from '../match/picker.ts';
import type { Solid } from '../match/solid.ts';
import { nearestAround } from '../match/nearest.ts';
import { findTarget } from '../match/target.ts';
import { Captures } from './captures.ts';
import { CloudView } from './cloud.ts';
import { aimPoint, fittedFov, flightPath } from './framing.ts';
import { Lamps } from './lamps.ts';
import { makeLight, makeLook, NO_MODEL, type Light, type Look } from './look.ts';
import { loadMesh } from './mesh.ts';
import { calm } from '../spring.ts';
import { Pipeline, type Shift } from './pipeline.ts';
import { Rig } from './rig.ts';

const SETTLE_MS = 150;
/** How long a flight takes: at least this, and more for every metre. */
const FLIGHT_MS = 950;
const FLIGHT_PER_METRE = 13;
const LONGEST_FLIGHT = 2100;
/** How closely the view follows the drone along a flight. */
const FOLLOW_MS = 900;
/** How much what lies behind the tower softens. */
const LENS = 0.0034;
/** How quickly that comes and goes when a photo is laid over the view. */
const LENS_MS = 160;
/**
 * Pixels between neighbouring points in one frame, at least. Each frame draws other points, so that
 * the picture they add up to holds them all.
 */
const FINEST = 1;
/** How much further apart they may be in each frame of a moving view. */
const MOVING = 1.45;
/** The least width of a point, in pixels. */
const SMALLEST = 1.3;
/** A very large window is drawn a little less finely, so that it moves as smoothly as a small one. */
const MOST_PIXELS = 7e6;
/** How close to a point a click has to be. */
const CLICK_PIXELS = 5;
/** Frames drawn before the opening starts. */
const WARM_UP = 3;
/** How long the scene takes to appear, in seconds. */
const REVEAL = 4.6;
const REVEALED = 6.5;
/** The edge between model and points starts at this height, and follows the slider this closely. */
const LOWEST = -12;
const FRONT_MS = 260;
/**
 * While the view moves, frames that miss the screen's beat draw a smaller share of the pixels anew,
 * down to this. A view at rest always gets them all.
 */
const LEAST_SHARE = 0.55;
/** Frames in a row that have to be in time before the share goes up again. */
const EASY = 24;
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
  private readonly cloud: CloudView;
  private readonly solid: Solid;
  /** Clicks pick points instead of moving the view. */
  measuring = false;
  private readonly look: Look;
  private readonly light: Light;
  private readonly lamps: Lamps;
  private readonly captures: Captures;
  /** The photo whose frame the stage is sized to hold. */
  private framed: Photo;
  private share = 1;
  /** How long the screen shows each frame, in milliseconds, as far as can be told. */
  private beat = 1000 / 60;
  private easy = 0;
  private readonly finest: number;
  private bornAt = 0;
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
  private model: Promise<Group> | null = null;
  /** How much of the tower is drawn as the model, from the ground up: 0 to 1. */
  private modelShare = 0;

  constructor(canvas: HTMLCanvasElement, stage: HTMLElement, tower: Tower, scan: Scan, events: Events) {
    this.canvas = canvas;
    this.stage = stage;
    this.tower = tower;
    this.events = events;
    this.framed = tower.photos[0]!;
    const light = lightly();
    this.renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.light = makeLight(scan.fade);
    this.pipeline = new Pipeline(this.renderer, this.light);

    this.look = makeLook(tower.center, tower.height);
    this.cloud = new CloudView(scan, this.look, this.renderer);
    // A phone fetches only what it looks at, and draws a few points fewer.
    this.cloud.eager = !light;
    this.finest = light ? 1.4 : FINEST;
    this.solid = scan.solid;
    this.lamps = new Lamps(this.renderer, this.light, (camera, target) => this.takeSight(camera, target), light);
    this.lamps.calm = calm();
    this.scene.add(this.cloud.group);
    this.captures = new Captures(tower, this.pipeline, () => { this.dirty = true; });
    this.over.add(this.captures.group);

    this.rig = new Rig(this.camera, tower.center, tower.height, tower.height * 3.2);
    this.rig.listen(canvas, { onGrab: () => this.grab() });

    const sizes = new ResizeObserver(() => this.resize());
    sizes.observe(stage);
    sizes.observe(canvas);
    this.resize();
    this.arrive();
    this.listenToPointer(canvas);
    this.renderer.setAnimationLoop((now) => this.tick(now));
  }

  /** Whether something stands between where a photo was taken and a point. */
  readonly hides = (photo: Photo, target: Vector3) => this.solid.hides(photo.position, target);

  /** Where a point falls in the window, or null when it is behind the view. */
  readonly project = (point: Vector3) => {
    const at = point.clone().project(this.camera);
    if (at.z > 1) return null;
    const box = this.canvas.getBoundingClientRect();
    return { x: box.left + (at.x + 1) / 2 * box.width, y: box.top + (1 - at.y) / 2 * box.height };
  };

  get pointCount() { return this.cloud.count; }

  showCaptures(visible: boolean) {
    this.captures.setVisible(visible);
    if (!visible) this.events.onHover(null, 0, 0);
  }

  /** Picks out one photo in the capture layer. */
  hoverPhoto(photo: Photo | null) { this.captures.hover(photo); }

  /** Marks the photo in the capture layer, and lights what it shows. Without one, all is lit. */
  markPhoto(photo: Photo | null) {
    this.captures.mark(photo);
    if (this.ride && !this.ride.ending) return;
    this.lamps.set(photo, this.seen()[1] ?? this.tower.center, performance.now());
    this.dirty = true;
  }

  /** Has photos ready that may be asked for next. */
  prepare(photos: Photo[]) { this.lamps.prepare(photos); }

  /** Draws how far a photo sees in each direction, to know what it shows and what is hidden from it. */
  private takeSight(camera: PerspectiveCamera, target: WebGLRenderTarget) {
    const { look, renderer } = this;
    const [reveal, stir] = [look.reveal.value, look.stir.value];
    [look.reveal.value, look.stir.value] = [100, 0];
    const perMetre = target.height / 2 / Math.tan(MathUtils.degToRad(camera.fov) / 2);
    this.cloud.choose({ camera, perMetre, apart: 0.8, smallest: 1.5, turn: 0 }, false);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(this.scene, camera);
    renderer.setRenderTarget(null);
    [look.reveal.value, look.stir.value] = [reveal, stir];
  }

  /** Keeps everything sharp, to compare the scene with a photo. */
  setSharp(sharp: boolean) {
    this.sharp = sharp;
  }

  /**
   * Draws the tower as the textured model up to a height, and as points above it. The model is
   * loaded the first time it is asked for.
   */
  async setModel(url: string, share: number) {
    if (share === this.modelShare) return;
    this.modelShare = share;
    this.model ??= loadMesh(url, this.look);
    const model = await this.model;
    if (!model) return;
    if (!model.parent) this.scene.add(model);
    const { modelFront } = this.look;
    if (modelFront.value === NO_MODEL) modelFront.value = LOWEST;
    this.dirty = true;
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
    this.lamps.between(from, from.flight === to.flight ? to : from, t);
    const next = Math.floor(at);
    this.lamps.prepare(photos.slice(next, next + 5));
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
  }

  /** 1 leaves everything outside the photo grey, 0 shows every colour. */
  setLampStrength(strength: number) {
    this.light.lampStrength.value = strength;
    this.dirty = true;
  }

  /** Moves the view to where the photo was taken, looking the same way. */
  flyTo(photo: Photo) {
    const { center, height } = this.tower;
    this.framed = photo;
    this.fly(photo.position, aimPoint(photo, center, height));
  }

  /** Hands the view to the person, wherever it is. */
  private grab() {
    if (this.flight || this.ride?.follow) this.rig.adopt();
    this.flight = null;
    if (this.ride?.ending) this.ride = null;
    if (this.ride) this.ride.follow = false;
    this.events.onGrab();
  }

  /** Closes in on a height of the tower, from the side the view is on now. */
  lookAt(point: Vector3) {
    this.grab();
    this.rig.approach(point.y - this.tower.center.y, 0.55);
  }

  private fly(to: Vector3, toAim: Vector3, length?: number) {
    const from = this.camera.position.clone();
    const fromAim = this.camera.getWorldDirection(new Vector3())
      .multiplyScalar(this.rig.distance).add(from);
    const aim = new Vector3();
    const path = flightPath(from, to, this.tower.center);
    const fromFov = this.camera.fov;
    if (this.ride?.ending) this.ride = null;
    const duration = calm() ? 0
      : length ?? Math.min(FLIGHT_MS + from.distanceTo(to) * FLIGHT_PER_METRE, LONGEST_FLIGHT);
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

  /** The opening move: from high and far, down to where the whole tower fills the stage. */
  private arrive() {
    const { center, height } = this.tower;
    const aim = center.clone().setY(height * 0.5);
    const away = height / 2 / Math.tan(this.fov() / 2) * 1.3;
    const to = aim.clone().add(new Vector3(0.62, 0.45, 1).setLength(away));
    if (calm()) {
      this.camera.position.copy(to);
      this.camera.lookAt(aim);
      this.rig.adopt();
      this.look.reveal.value = 100;
      return;
    }
    this.camera.position.copy(center).add(new Vector3(-height * 0.5, height * 0.55, height * 1.9));
    this.camera.lookAt(aim);
    this.rig.adopt();
    this.fly(to, aim, REVEAL * 1000);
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
    if (warm) this.flight?.(now);
    if (this.ride?.follow) {
      const near = 1 - Math.exp(-passed / FOLLOW_MS);
      // Swings round the tower, and stays turned to it however far there is to go.
      const { eye, aim } = this.ride;
      const facing = () => new Quaternion().setFromRotationMatrix(
        new Matrix4().lookAt(this.camera.position, aim, this.camera.up));
      const aside = facing().invert().multiply(this.camera.quaternion).slerp(new Quaternion(), near);
      this.camera.position.copy(flightPath(this.camera.position, eye, this.tower.center)(near));
      this.camera.quaternion.copy(facing()).multiply(aside);
    } else if (!this.flight) {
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
    if (warm) this.animate(now, passed);
    else this.dirty = true;
    // Ignore the last crawl of the easing, which nobody can see.
    if (this.flight || moved > this.rig.distance * 5e-4) {
      this.movedAt = now;
      this.settled = false;
    }
    if (moved > 0) this.events.onMove(...this.seen());
    if (!this.settled && now - this.movedAt > SETTLE_MS) {
      this.settled = true;
      const [view, target] = this.seen();
      this.events.onSettle(view, target);
    }

    if (this.settled && this.ride?.ending) {
      this.ride = null;
      this.rig.adopt();
    }

    this.pace(passed);
    if (this.dirty || this.pipeline.unfinished) {
      const ratio = this.renderer.getPixelRatio();
      const { camera, scene, over, shift, pipeline, dirty } = this;
      const perMetre = this.stage.clientHeight * ratio / 2 / Math.tan(MathUtils.degToRad(camera.fov) / 2);
      const share = dirty ? this.share : 1;
      this.cloud.choose({
        camera, perMetre: perMetre * share, smallest: SMALLEST, turn: pipeline.turn,
        apart: dirty ? this.finest * MOVING : this.finest,
      });
      pipeline.blur(camera, this.tower.center, this.lens * perMetre);
      pipeline.render({ solid: scene, over, camera, still: !dirty, shift, share });
      this.dirty = false;
    }
  }

  /** Keeps up with the screen, whatever else keeps the graphics card busy. */
  private pace(passed: number) {
    if (passed > 200) return;                              // a hidden or sleeping page says nothing
    // The quickest frames show the beat. It drifts up slowly, for a window that changes screens.
    this.beat = passed > 4 ? Math.min(this.beat * 1.0005, passed, 1000 / 60) : this.beat;
    if (this.settled) return;
    if (passed > this.beat * 1.45) {
      this.share = Math.max(this.share * 0.94, LEAST_SHARE);
      this.easy = 0;
    } else if (++this.easy > EASY) {
      this.share = Math.min(this.share * 1.03, 1);
      this.easy = EASY / 2;
    }
  }

  /** Steps the opening, the change of lamp, and the change between points and model. */
  private animate(now: number, passed: number) {
    const { reveal, modelFront, stir } = this.look;
    const lens = this.sharp ? 0 : LENS;
    if (this.lens !== lens) {
      this.lens += (lens - this.lens) * (1 - Math.exp(-passed / LENS_MS));
      if (Math.abs(this.lens - lens) < LENS * 0.01) this.lens = lens;
      this.dirty = true;
    }
    if (modelFront.value !== NO_MODEL) {
      const end = LOWEST + this.modelShare * (this.tower.height + 12 - LOWEST);
      const left = end - modelFront.value;
      if (left) this.dirty = true;
      if (Math.abs(left) < 0.05) modelFront.value = this.modelShare ? end : NO_MODEL;
      else modelFront.value += left * (calm() ? 1 : 1 - Math.exp(-passed / FRONT_MS));
      stir.value = calm() ? 0 : MathUtils.smoothstep(Math.abs(left), 0, 9);
    } else stir.value = 0;
    if (this.captures.step(calm() ? Infinity : Math.min(passed, 100))) this.dirty = true;
    if (reveal.value < REVEALED) {
      this.bornAt ||= now;
      reveal.value = (now - this.bornAt) / 1000;
      if (reveal.value > REVEALED) reveal.value = 100;
      this.dirty = true;
    }
    if (this.lamps.step(now, passed)) this.dirty = true;
    if (this.cloud.stream()) {
      this.lamps.refresh();
      this.dirty = true;
    }
  }

  private seen(): [View, Vector3 | null] {
    const direction = this.camera.getWorldDirection(new Vector3());
    const { center, height } = this.tower;
    return [
      { position: this.camera.position.clone(), vfov: this.fov() },
      findTarget(this.camera.position, direction, this.solid, center, height)];
  }

  /** Centres the view on the stage, and moves the picture by a part of a pixel. */
  private readonly shift: Shift = (x, y) => {
    const { stage, canvas } = this;
    const [box, window] = [stage.getBoundingClientRect(), canvas.getBoundingClientRect()];
    const ratio = this.renderer.getPixelRatio();
    this.camera.setViewOffset(box.width, box.height,
      window.left - box.left + x / ratio, window.top - box.top + y / ratio, window.width, window.height);
  };

  private resize() {
    const { stage } = this;
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight || !stage.clientWidth || !stage.clientHeight) return;
    const ratio = Math.min(devicePixelRatio, 2, Math.sqrt((lightly() ? MOST_PIXELS / 4 : MOST_PIXELS) / clientWidth / clientHeight));
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.pipeline.setSize(clientWidth, clientHeight, ratio);
    this.camera.aspect = stage.clientWidth / stage.clientHeight;
    this.camera.fov = MathUtils.radToDeg(this.fov());
    this.shift(0, 0);
    this.dirty = true;
    this.settled = false;
  }

  /** The point that was clicked on, read from the picture, or null when there is nothing near it. */
  private pointUnder(x: number, y: number): Vector3 | null {
    const box = this.canvas.getBoundingClientRect();
    const { x: width, y: height } = this.pipeline.size.value;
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
      const point = findTarget(raycaster.ray.origin, raycaster.ray.direction, this.solid, this.tower.center, this.tower.height);
      if (point && !this.measuring) this.lookAt(point);
    });
  }
}
