import {
  DepthTexture, FloatType, LinearFilter, LinearMipmapLinearFilter, MathUtils, NearestFilter, SRGBColorSpace, Texture,
  WebGLRenderTarget, type Matrix4, type PerspectiveCamera, type Vector3, type WebGLRenderer,
} from 'three';
import type { Photo } from '../data/poses.ts';
import { cameraOf, DAYLIGHT, lampOf, type Light } from './look.ts';

/** How long the light of a new photo takes to wash over the scene. */
const WAVE_MS = 1000;
/** How far it gets in that time, in metres. */
const WAVE_REACH = 420;
/** How quickly a photo that has just loaded comes through. */
const APPEAR_MS = 260;
/** Pixels across the picture of what a photo can see. */
const SIGHT = 1280;
/** Photos kept on the graphics card. */
const KEPT = 8;

interface Loaded { texture: Texture | null; there: number; used: number }

/** Draws, into a target, how far a camera sees in every direction. */
export type TakeSight = (camera: PerspectiveCamera, target: WebGLRenderTarget) => void;

/**
 * The photo in the panel lights the scene. Its own pixels are laid over everything it can see. When
 * another photo takes over, its light spreads out from what the person is looking at.
 */
export class Lamps {
  private readonly renderer: WebGLRenderer;
  private readonly light: Light;
  private readonly takeSight: TakeSight;
  private readonly small: boolean;
  private readonly photos = new Map<Photo, Loaded>();
  private readonly sights: [WebGLRenderTarget, WebGLRenderTarget];
  private from: Photo | null = null;
  private to: Photo | null = null;
  private next: { photo: Photo | null; at: Vector3 } | null = null;
  private since = 0;
  private stale = 0;
  private uses = 0;
  /** Without waves, for people who asked for less motion. */
  calm = false;

  /** With `small`, it uses smaller photos and keeps fewer of them. */
  constructor(renderer: WebGLRenderer, light: Light, takeSight: TakeSight, small = false) {
    this.small = small;
    this.renderer = renderer;
    this.light = light;
    this.takeSight = takeSight;
    const sight = () => {
      const target = new WebGLRenderTarget(4, 4, { minFilter: NearestFilter, magFilter: NearestFilter });
      target.depthTexture = new DepthTexture(4, 4, FloatType);
      return target;
    };
    this.sights = [sight(), sight()];
  }

  /** The photo whose light is on, or on its way. */
  get photo() { return this.next ? this.next.photo : this.to; }

  /** Lights the scene with a photo, from a spot outwards. Without a photo, everything is lit. */
  set(photo: Photo | null, at: Vector3, now: number) {
    if (photo === this.photo && this.since) return;
    if (this.since && now - this.since < WAVE_MS * 0.6) {  // let the last one get most of the way
      this.next = { photo, at };
      return;
    }
    this.next = null;
    this.swap();
    this.aim(1, photo);
    this.light.wave.value.copy(at);
    this.light.lampMix.value = 0;
    this.since = now;
  }

  /** Lights the scene as a drone does between two photos. `share` is how near it is to the second. */
  between(from: Photo, to: Photo, share: number) {
    this.next = null;
    this.since = 0;
    if (from === this.to && from !== to) this.swap();
    if (this.from !== from) this.aim(0, from);
    if (this.to !== to) this.aim(1, to);
    this.light.waveReach.value = -1;
    this.light.lampMix.value = from === to ? 1 : share;
  }

  /** Has photos at hand before they are needed. */
  prepare(photos: Photo[]) { for (const photo of photos) this.load(photo); }

  /** More of the scene has loaded, so what the photos can see is known better. */
  refresh() { this.stale ||= performance.now(); }

  /** Gives true when there is something new to draw. */
  step(now: number, passed: number): boolean {
    const { light } = this;
    let news = false;
    for (const [side, photo] of [[0, this.from], [1, this.to]] as const) {
      const loaded = photo && this.photos.get(photo);
      const there = side ? light.thereTo : light.thereFrom;
      if (!loaded?.texture) { there.value = 0; continue; }
      if (loaded.there < 1) {
        loaded.there = Math.min(loaded.there + passed / APPEAR_MS, 1);
        news = true;
      }
      (side ? light.photoTo : light.photoFrom).value = loaded.texture;
      there.value = MathUtils.smoothstep(loaded.there, 0, 1);
    }
    if (this.stale && now - this.stale > 400) {
      this.stale = 0;
      if (this.from) this.look(0, this.from);
      if (this.to) this.look(1, this.to);
      news = true;
    }
    if (this.since && light.lampMix.value < 1) {
      const t = this.calm ? 1 : Math.min((now - this.since) / WAVE_MS, 1);
      light.waveReach.value = WAVE_REACH * t ** 2.4;
      light.lampMix.value = t;
      news = true;
    }
    if (this.next && now - this.since >= WAVE_MS * 0.6) {
      const { photo, at } = this.next;
      this.next = null;
      this.set(photo, at, now);
      news = true;
    }
    return news;
  }

  /** What was arriving is now what is being left. */
  private swap() {
    const { light, sights } = this;
    this.from = this.to;
    [light.lampFrom.value, light.lampTo.value] = [light.lampTo.value, light.lampFrom.value];
    [light.photoFrom.value, light.photoTo.value] = [light.photoTo.value, light.photoFrom.value];
    [light.thereFrom.value, light.thereTo.value] = [light.thereTo.value, light.thereFrom.value];
    sights.reverse();
    light.sightFrom.value = sights[0].depthTexture;
    light.sightTo.value = sights[1].depthTexture;
    this.to = null;
  }

  private aim(side: 0 | 1, photo: Photo | null) {
    const { light } = this;
    if (side) this.to = photo; else this.from = photo;
    (side ? light.lampTo : light.lampFrom).value = photo ? lampOf(photo) : (DAYLIGHT.clone() as Matrix4);
    (side ? light.thereTo : light.thereFrom).value = 0;
    if (!photo) return;
    this.load(photo);
    this.look(side, photo);
  }

  private look(side: 0 | 1, photo: Photo) {
    const target = this.sights[side];
    target.setSize(SIGHT, Math.round(SIGHT / photo.aspect));
    this.takeSight(cameraOf(photo), target);
    (side ? this.light.sightTo : this.light.sightFrom).value = target.depthTexture;
  }

  private load(photo: Photo) {
    const known = this.photos.get(photo);
    if (known) { known.used = ++this.uses; return; }
    const loaded: Loaded = { texture: null, there: 0, used: ++this.uses };
    this.photos.set(photo, loaded);
    void picture(this.small ? photo.mid : photo.full).then((image) => {
      if (this.photos.get(photo) !== loaded) { image.close(); return; }
      const texture = new Texture(image);
      texture.colorSpace = SRGBColorSpace;
      texture.flipY = false;                               // the picture was turned over while it was read
      texture.minFilter = LinearMipmapLinearFilter;
      texture.magFilter = LinearFilter;
      texture.anisotropy = 4;
      texture.needsUpdate = true;
      texture.onUpdate = () => image.close();
      this.renderer.initTexture(texture);
      loaded.texture = texture;
    }, () => { this.photos.delete(photo); });
    if (this.photos.size > (this.small ? KEPT / 2 : KEPT)) this.drop();
  }

  /** Lets go of the photo that was used longest ago. */
  private drop() {
    let oldest: Photo | null = null;
    for (const [photo, { used }] of this.photos) {
      if (photo === this.from || photo === this.to) continue;
      if (!oldest || used < this.photos.get(oldest)!.used) oldest = photo;
    }
    if (!oldest) return;
    this.photos.get(oldest)!.texture?.dispose();
    this.photos.delete(oldest);
  }
}

async function picture(url: string): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} could not be loaded`);
  return createImageBitmap(await response.blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'none' });
}
