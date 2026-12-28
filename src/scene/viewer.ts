import {
  CircleGeometry, Color, DirectionalLight, Fog, HemisphereLight, MathUtils, Mesh,
  MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Raycaster, Scene, Vector2,
  Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Photo, Tower } from '../data/poses.ts';
import type { View } from '../match/picker.ts';
import { findTarget } from '../match/target.ts';
import { Captures } from './captures.ts';
import { aimPoint, fittedFov, flightPath } from './framing.ts';
import type { TowerModel } from './tower.ts';

const SETTLE_MS = 150;
const FLIGHT_MS = 1100;
/** How quickly the view glides to a stop after a drag. */
const GLIDE_MS = 130;

interface Events {
  /** The view has stopped moving. `target` is what it looks at, or null when it faces away. */
  onSettle(view: View, target: Vector3 | null): void;
  /** The person has started to move the view. */
  onGrab(): void;
  /** A photo in the capture layer was double-clicked. */
  onOpen(photo: Photo): void;
  onHover(photo: Photo | null, x: number, y: number): void;
}

export class Viewer {
  private readonly host: HTMLElement;
  private readonly tower: Tower;
  private readonly events: Events;
  private readonly renderer = new WebGLRenderer({ antialias: true });
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(46, 1, 0.1, 2000);
  private readonly controls: OrbitControls;
  private readonly model: TowerModel;
  private readonly captures: Captures;
  /** The photo whose frame the window is sized to hold. */
  private framed: Photo;
  private dirty = true;
  private settled = false;
  private movedAt = 0;
  private lastTick = 0;
  private readonly lastEye = new Vector3();
  private readonly lastAim = new Vector3();
  private flight: ((now: number) => void) | null = null;

  constructor(host: HTMLElement, tower: Tower, model: TowerModel, events: Events) {
    this.host = host;
    this.tower = tower;
    this.events = events;
    this.framed = tower.photos[0]!;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    host.prepend(this.renderer.domElement);

    this.model = model;
    this.captures = new Captures(tower.photos, () => { this.dirty = true; });
    this.scene.add(this.model.group, this.captures.group);
    this.addSurroundings();

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.minDistance = 2;
    this.controls.maxDistance = tower.height * 6;
    this.controls.maxPolarAngle = Math.PI * 0.68;
    this.controls.addEventListener('start', () => {
      this.flight = null;
      events.onGrab();
    });
    const { center, height } = tower;
    this.controls.target.copy(center).setY(height * 0.5);
    this.camera.position.copy(center).add(new Vector3(height * 0.8, height * 0.62, height * 1.05));

    this.listenToPointer();
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.renderer.setAnimationLoop((now) => this.tick(now));
  }

  showCaptures(visible: boolean) {
    this.captures.setVisible(visible);
    if (!visible) this.events.onHover(null, 0, 0);
  }

  markPhoto(photo: Photo | null) {
    this.captures.mark(photo);
  }

  /** Moves the view to where the photo was taken, looking the same way. */
  flyTo(photo: Photo) {
    const { center, height } = this.tower;
    const from = this.camera.position.clone();
    const fromAim = this.controls.target.clone();
    const toAim = aimPoint(photo, center, height);
    const path = flightPath(from, photo.position, center);
    this.framed = photo;
    const fromFov = this.camera.fov;
    const toFov = this.fov();
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : FLIGHT_MS;
    const start = performance.now();
    this.flight = (now) => {
      const t = duration ? MathUtils.clamp((now - start) / duration, 0, 1) : 1;
      const eased = MathUtils.smootherstep(t, 0, 1);
      this.camera.position.copy(path(eased));
      this.controls.target.lerpVectors(fromAim, toAim, eased);
      this.camera.fov = MathUtils.lerp(fromFov, toFov, eased);
      this.camera.updateProjectionMatrix();
      if (t === 1) this.flight = null;
    };
  }

  private fov() {
    return MathUtils.radToDeg(fittedFov(this.framed.vfov, this.framed.aspect, this.camera.aspect));
  }

  private tick(now: number) {
    this.flight?.(now);
    // OrbitControls eases per frame. Scale it by time so it feels the same at any frame rate.
    this.controls.dampingFactor = 1 - Math.exp(-(now - this.lastTick) / GLIDE_MS);
    this.lastTick = now;
    this.controls.update();
    const { position } = this.camera;
    const aim = this.controls.target;
    const moved = position.distanceTo(this.lastEye) + aim.distanceTo(this.lastAim);
    if (moved > 0) {
      this.lastEye.copy(position);
      this.lastAim.copy(aim);
      this.captures.hideNear(position);
      this.dirty = true;
    }
    // Ignore the last crawl of the easing, which nobody can see.
    if (this.flight || moved > position.distanceTo(aim) * 5e-4) {
      this.movedAt = now;
      this.settled = false;
    }
    if (!this.settled && now - this.movedAt > SETTLE_MS) {
      this.settled = true;
      this.settle();
    }
    if (this.dirty) {
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
    }
  }

  private settle() {
    const direction = this.camera.getWorldDirection(new Vector3());
    const { center, height } = this.tower;
    this.events.onSettle(
      { position: this.camera.position.clone(), vfov: MathUtils.degToRad(this.camera.fov) },
      findTarget(this.camera.position, direction, this.model.solids, center, height));
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!width || !height) return;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.fov = this.fov();
    this.camera.updateProjectionMatrix();
    this.dirty = true;
    this.settled = false;
  }

  private addSurroundings() {
    const { center, height } = this.tower;
    const sky = new Color('#cfdee6');
    this.scene.background = sky;
    this.scene.fog = new Fog(sky, height * 4, height * 16);

    const flat = (geometry: CircleGeometry | PlaneGeometry, color: string, y: number) => {
      const mesh = new Mesh(geometry.rotateX(-Math.PI / 2), new MeshStandardMaterial({ color, roughness: 1 }));
      mesh.position.copy(center).setY(y);
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    };
    if (this.tower.model) {                                // it brings its own ground, which is not flat
      flat(new CircleGeometry(height * 20, 64), '#a3ab93', -1.5);
    } else {
      flat(new CircleGeometry(height * 20, 64), '#a3ab93', -0.05);
      flat(new PlaneGeometry(22, 22), '#c9c7bc', 0);
    }

    this.scene.add(new HemisphereLight('#eaf3f8', '#8d9480', 1.9));
    const sun = new DirectionalLight('#fff6e6', 2.6);
    sun.target.position.copy(center).setY(height / 2);
    sun.position.copy(sun.target.position).add(new Vector3(0.5, 0.75, 0.45).multiplyScalar(height * 2));
    sun.castShadow = true;
    const reach = height * 0.8;
    Object.assign(sun.shadow.camera, {
      left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: height * 5,
    });
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.normalBias = 0.05;
    this.scene.add(sun, sun.target);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;            // nothing that casts a shadow moves
    this.renderer.shadowMap.needsUpdate = true;
  }

  private listenToPointer() {
    const canvas = this.renderer.domElement;
    const raycaster = new Raycaster();
    const under = (event: MouseEvent) => {
      const box = canvas.getBoundingClientRect();
      raycaster.setFromCamera(new Vector2(
        ((event.clientX - box.left) / box.width) * 2 - 1,
        1 - ((event.clientY - box.top) / box.height) * 2), this.camera);
      return this.captures.pick(raycaster);
    };
    const hover = (photo: Photo | null, event: PointerEvent) => {
      this.captures.hover(photo);
      canvas.style.cursor = photo ? 'pointer' : '';
      const box = canvas.getBoundingClientRect();
      this.events.onHover(photo, event.clientX - box.left, event.clientY - box.top);
    };
    canvas.addEventListener('pointermove', (e) => hover(e.buttons ? null : under(e), e));
    canvas.addEventListener('pointerleave', (e) => hover(null, e));
    canvas.addEventListener('dblclick', (e) => {
      const photo = under(e);
      if (photo) this.events.onOpen(photo);
    });
  }
}
