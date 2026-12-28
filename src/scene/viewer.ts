import { MathUtils, PerspectiveCamera, Raycaster, Scene, Vector2, Vector3, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Photo, Tower } from '../data/poses.ts';
import type { View } from '../match/picker.ts';
import type { Solid } from '../match/solid.ts';
import { findTarget } from '../match/target.ts';
import { Captures } from './captures.ts';
import { CloudView, solidOf, type Clouds } from './cloud.ts';
import { aimPoint, fittedFov, flightPath } from './framing.ts';
import { lampOf, makeLook, NO_LAMP, type Look } from './look.ts';
import { Pipeline } from './pipeline.ts';

const SETTLE_MS = 150;
const FLIGHT_MS = 1400;
const LAMP_MS = 450;
/** How quickly the view glides to a stop after a drag. */
const GLIDE_MS = 130;
/** How long the scene takes to appear, in seconds. */
const REVEAL = 4.6;
/** Slower than this and moving views are drawn with fewer points. */
const SLOW_FRAME_MS = 24;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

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
}

export class Viewer {
  private readonly stage: HTMLElement;
  private readonly tower: Tower;
  private readonly events: Events;
  private readonly renderer: WebGLRenderer;
  private readonly pipeline: Pipeline;
  private readonly scene = new Scene();
  private readonly over = new Scene();
  private readonly camera = new PerspectiveCamera(46, 1, 0.3, 1500);
  private readonly controls: OrbitControls;
  private readonly cloud: CloudView;
  private readonly solid: Solid;
  private readonly look: Look;
  private readonly captures: Captures;
  /** The photo whose frame the stage is sized to hold. */
  private framed: Photo;
  private lamp: Photo | null = null;
  private lampSince = 0;
  private share = 1;
  private bornAt = 0;
  private dirty = true;
  private settled = false;
  private movedAt = 0;
  private lastTick = 0;
  private readonly lastEye = new Vector3();
  private readonly lastAim = new Vector3();
  private flight: ((now: number) => void) | null = null;

  /** `canvas` fills the window. `stage` is the part of it the panel leaves free. */
  constructor(canvas: HTMLCanvasElement, stage: HTMLElement, tower: Tower, clouds: Clouds, events: Events) {
    this.stage = stage;
    this.tower = tower;
    this.events = events;
    this.framed = tower.photos[0]!;
    this.renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.pipeline = new Pipeline(this.renderer);

    this.look = makeLook(tower.center, tower.height);
    this.cloud = new CloudView(clouds, this.look);
    this.solid = solidOf(clouds);
    this.scene.add(this.cloud.group);
    this.captures = new Captures(tower.photos, this.pipeline, () => { this.dirty = true; });
    this.over.add(this.captures.group);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.minDistance = 2;
    this.controls.maxDistance = tower.height * 3.2;
    this.controls.maxPolarAngle = Math.PI * 0.68;
    this.controls.addEventListener('start', () => {
      this.flight = null;
      events.onGrab();
    });

    new ResizeObserver(() => this.resize()).observe(stage);
    this.resize();
    this.arrive();
    this.listenToPointer(canvas);
    this.renderer.setAnimationLoop((now) => this.tick(now));
  }

  get pointCount() { return this.cloud.count; }

  showCaptures(visible: boolean) {
    this.captures.setVisible(visible);
    if (!visible) this.events.onHover(null, 0, 0);
  }

  /** Marks the photo in the capture layer, and lights what it shows. */
  markPhoto(photo: Photo | null) {
    this.captures.mark(photo);
    if (photo === this.lamp) return;
    this.lamp = photo;
    const { lampFrom, lampTo, lampMix } = this.look;
    lampFrom.value.copy(lampTo.value);
    lampTo.value.copy(photo ? lampOf(photo) : NO_LAMP);
    lampMix.value = 0;
    this.lampSince = performance.now();
  }

  /** 1 leaves everything outside the photo grey, 0 shows every colour. */
  setLampStrength(strength: number) {
    this.look.lampStrength.value = strength;
    this.dirty = true;
  }

  /** Moves the view to where the photo was taken, looking the same way. */
  flyTo(photo: Photo) {
    const { center, height } = this.tower;
    this.framed = photo;
    this.fly(photo.position, aimPoint(photo, center, height), FLIGHT_MS);
  }

  /** Turns and closes in on a point, from the side the view is on now. */
  lookAt(point: Vector3) {
    const away = this.camera.position.clone().sub(this.controls.target);
    away.setLength(MathUtils.clamp(away.length() * 0.6, 12, 60));
    this.fly(point.clone().add(away), point, FLIGHT_MS * 0.7);
  }

  private fly(to: Vector3, toAim: Vector3, length: number) {
    const from = this.camera.position.clone();
    const fromAim = this.controls.target.clone();
    const path = flightPath(from, to, this.tower.center);
    const fromFov = this.camera.fov;
    const duration = calm() ? 0 : length;
    const start = performance.now();
    this.flight = (now) => {
      const t = duration ? MathUtils.clamp((now - start) / duration, 0, 1) : 1;
      const eased = MathUtils.smootherstep(t, 0, 1);
      this.camera.position.copy(path(eased));
      this.controls.target.lerpVectors(fromAim, toAim, eased);
      this.camera.fov = MathUtils.lerp(fromFov, this.fov().window, eased);
      this.camera.updateProjectionMatrix();
      if (t === 1) this.flight = null;
    };
  }

  /** The opening move: from high and far, down to where the whole tower fills the stage. */
  private arrive() {
    const { center, height } = this.tower;
    const to = center.clone().add(new Vector3(height * 0.62, height * 0.95, height * 1.0));
    const aim = center.clone().setY(height * 0.52);
    this.controls.target.copy(aim);
    if (calm()) {
      this.camera.position.copy(to);
      this.look.reveal.value = 100;
      return;
    }
    this.camera.position.copy(center).add(new Vector3(-height * 0.5, height * 0.55, height * 1.9));
    this.fly(to, aim, REVEAL * 1000);
  }

  /** The vertical field of view, in degrees, of the stage and of the whole window. */
  private fov() {
    const { clientWidth, clientHeight } = this.stage;
    const stage = fittedFov(this.framed.vfov, this.framed.aspect, clientWidth / clientHeight);
    const window = 2 * Math.atan(Math.tan(stage / 2) * innerHeight / clientHeight);
    return { stage: MathUtils.radToDeg(stage), window: MathUtils.radToDeg(window) };
  }

  private tick(now: number) {
    const passed = now - this.lastTick;
    this.lastTick = now;
    this.flight?.(now);
    // OrbitControls eases per frame. Scale it by time so it feels the same at any frame rate.
    this.controls.dampingFactor = 1 - Math.exp(-passed / GLIDE_MS);
    this.controls.update();
    const { position } = this.camera;
    position.y = Math.max(position.y, 1);
    const aim = this.controls.target;
    const moved = position.distanceTo(this.lastEye) + aim.distanceTo(this.lastAim);
    if (moved > 0) {
      this.lastEye.copy(position);
      this.lastAim.copy(aim);
      this.captures.hideNear(position);
      this.dirty = true;
    }
    this.animate(now);
    // Ignore the last crawl of the easing, which nobody can see.
    if (this.flight || moved > position.distanceTo(aim) * 5e-4) {
      this.movedAt = now;
      this.settled = false;
    }
    if (moved > 0) this.events.onMove(...this.seen());
    if (!this.settled && now - this.movedAt > SETTLE_MS) {
      this.settled = true;
      this.events.onSettle(...this.seen());
    }

    const moving = !this.settled;
    if (moving && passed < 500) {
      if (passed > SLOW_FRAME_MS) this.share = Math.max(this.share * 0.85, 0.2);
      else if (passed < 13) this.share = Math.min(this.share * 1.03, 1);
    }
    if (this.dirty || this.pipeline.unfinished) {
      const ratio = this.renderer.getPixelRatio();
      this.cloud.thin(moving ? this.share : 1);
      this.cloud.scale(innerHeight * ratio / 2 / Math.tan(MathUtils.degToRad(this.camera.fov) / 2), ratio);
      this.pipeline.render(this.scene, this.over, this.camera, !this.dirty, (x, y) => this.aimCanvas(x, y));
      this.dirty = false;
    }
  }

  /** Steps the opening and the change of lamp. */
  private animate(now: number) {
    const { reveal, lampMix } = this.look;
    if (reveal.value < 10) {
      this.bornAt ||= now;
      reveal.value = (now - this.bornAt) / 1000;
      this.dirty = true;
    }
    if (lampMix.value < 1) {
      lampMix.value = calm() ? 1 : MathUtils.smoothstep(now - this.lampSince, 0, LAMP_MS);
      this.dirty = true;
    }
  }

  private seen(): [View, Vector3 | null] {
    const direction = this.camera.getWorldDirection(new Vector3());
    const { center, height } = this.tower;
    return [
      { position: this.camera.position.clone(), vfov: MathUtils.degToRad(this.fov().stage) },
      findTarget(this.camera.position, direction, this.solid, center, height)];
  }

  /** Puts the middle of the view in the middle of the stage, plus a part of a pixel. */
  private aimCanvas(x: number, y: number) {
    const box = this.stage.getBoundingClientRect();
    const ratio = this.renderer.getPixelRatio();
    this.camera.setViewOffset(innerWidth, innerHeight,
      innerWidth / 2 - (box.left + box.width / 2) + x / ratio,
      innerHeight / 2 - (box.top + box.height / 2) + y / ratio, innerWidth, innerHeight);
  }

  private resize() {
    if (!this.stage.clientWidth || !this.stage.clientHeight) return;
    const ratio = Math.min(devicePixelRatio, 2);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.pipeline.setSize(innerWidth, innerHeight, ratio);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.fov = this.fov().window;
    this.aimCanvas(0, 0);
    this.dirty = true;
    this.settled = false;
  }

  private listenToPointer(canvas: HTMLCanvasElement) {
    const raycaster = new Raycaster();
    const aim = (event: MouseEvent) => {
      raycaster.setFromCamera(new Vector2(
        (event.clientX / innerWidth) * 2 - 1, 1 - (event.clientY / innerHeight) * 2), this.camera);
      return raycaster;
    };
    const hover = (photo: Photo | null, event: PointerEvent) => {
      this.captures.hover(photo);
      canvas.style.cursor = photo ? 'pointer' : '';
      this.events.onHover(photo, event.clientX, event.clientY);
    };
    canvas.addEventListener('pointermove', (e) => hover(e.buttons ? null : this.captures.pick(aim(e)), e));
    canvas.addEventListener('pointerleave', (e) => hover(null, e));
    canvas.addEventListener('dblclick', (e) => {
      const photo = this.captures.pick(aim(e));
      if (photo) {
        this.events.onOpen(photo);
        return;
      }
      const point = this.solid.cast(raycaster.ray.origin, raycaster.ray.direction);
      if (point) {
        this.events.onGrab();
        this.lookAt(point);
      }
    });
  }
}
