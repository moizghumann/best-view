import {
  BufferAttribute, BufferGeometry, CustomBlending, DataArrayTexture, DoubleSide, DynamicDrawUsage, Group,
  InstancedBufferAttribute, InstancedMesh, LinearFilter, LineSegments, Matrix4, NoBlending, OneFactor,
  OneMinusSrcAlphaFactor, PlaneGeometry, Raycaster, ReverseSubtractEquation, RGBAFormat, ShaderMaterial,
  SrcAlphaFactor, SRGBColorSpace, UnsignedByteType, Vector3,
  type DepthTexture, type IUniform, type Vector2,
} from 'three';
import type { Photo, Sheet, Tower } from '../data/poses.ts';
import { cardWidth } from './framing.ts';

const THUMB = { width: 192, height: 128 };
/** Points on each photo's outline: four lines from the camera to the corners of its card. */
const LINES = 8;
/** How long the layer takes to unfold along the flights, and to fold away, in milliseconds. */
const UNFOLD_MS = 1100;
const FOLD_MS = 260;

export interface Behind { depth: IUniform<DepthTexture | null>; resolution: IUniform<Vector2> }

export const HIDDEN = /* glsl */`
  uniform highp sampler2D depth;
  uniform vec2 resolution;
  bool hidden() { return gl_FragCoord.z > texture2D(depth, gl_FragCoord.xy / resolution).x + 1e-7; }
`;
/**
 * For lines and dots over the scene. The alpha they leave tells the pipeline that this is no part of
 * the scene: below 0, and as far below as the line is strong.
 */
export const OVERLAID = {
  transparent: true,
  depthWrite: false,
  blending: CustomBlending,
  blendSrc: SrcAlphaFactor,
  blendDst: OneMinusSrcAlphaFactor,
  blendEquationAlpha: ReverseSubtractEquation,
  blendSrcAlpha: OneFactor,
  blendDstAlpha: OneMinusSrcAlphaFactor,
} as const;

/** The line each flight followed, as pairs of points. Gaps in a flight are left open. */
export function route(photos: Photo[]): { at: Vector3; order: number }[] {
  const pairs: { at: Vector3; order: number }[] = [];
  for (let i = 1; i < photos.length; i++) {
    const [a, b] = [photos[i - 1]!, photos[i]!];
    if (a.flight === b.flight && a.position.distanceTo(b.position) < 12) {
      const order = i / photos.length;
      pairs.push({ at: a.position, order }, { at: b.position, order });
    }
  }
  return pairs;
}

/** How far a photo has unfolded. Photos follow one another in the order they were taken. */
const GROWN = /* glsl */`
  uniform float unfolded;
  float grown(float order) { return smoothstep(order * 0.65, order * 0.65 + 0.35, unfolded); }
`;

/**
 * Every photo, hung in front of the spot it was taken from and turned the way the camera was
 * turned, with lines back to the lens showing where it points. A thin line follows each flight.
 */
export class Captures {
  readonly group = new Group();
  private readonly photos: Photo[];
  private readonly sheet: Sheet | null;
  private readonly size: number;
  private readonly cards: InstancedMesh<PlaneGeometry, ShaderMaterial>;
  private readonly lines: LineSegments<BufferGeometry, ShaderMaterial>;
  private readonly thumbs: DataArrayTexture;
  private readonly marks: InstancedBufferAttribute;
  private readonly onChange: () => void;
  private hidden = new Set<number>();
  private marked: Photo | null = null;
  private hovered: Photo | null = null;
  private loading = false;
  private wanted = false;
  private readonly unfolded: IUniform<number> = { value: 0 };

  constructor({ photos, sheet }: Tower, behind: Behind, onChange: () => void) {
    this.photos = photos;
    this.sheet = sheet;
    this.onChange = onChange;
    this.size = cardWidth(photos);
    const count = photos.length;

    const pixels = new Uint8Array(THUMB.width * THUMB.height * 4 * count).fill(40);
    this.thumbs = new DataArrayTexture(pixels, THUMB.width, THUMB.height, count);
    this.thumbs.format = RGBAFormat;
    this.thumbs.type = UnsignedByteType;
    this.thumbs.colorSpace = SRGBColorSpace;
    this.thumbs.minFilter = this.thumbs.magFilter = LinearFilter;
    this.thumbs.needsUpdate = true;

    const plane = new PlaneGeometry(1, 1);
    this.marks = new InstancedBufferAttribute(new Float32Array(count), 1);
    plane.setAttribute('mark', this.marks);
    plane.setAttribute('layer', new InstancedBufferAttribute(
      Float32Array.from(photos, (_, i) => i), 1));
    this.cards = new InstancedMesh(plane, new ShaderMaterial({
      side: DoubleSide,
      blending: NoBlending,
      uniforms: { ...behind, thumbs: { value: this.thumbs }, unfolded: this.unfolded },
      vertexShader: /* glsl */`
        ${GROWN}
        attribute float layer;
        attribute float mark;
        varying vec2 vUv;
        varying float vLayer;
        varying float vMark;
        void main() {
          vUv = uv;
          vLayer = layer;
          vMark = mark;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix
            * vec4(position * grown(layer / ${count.toFixed(1)}), 1.0);
        }`,
      fragmentShader: /* glsl */`
        ${HIDDEN}
        precision highp sampler2DArray;
        uniform sampler2DArray thumbs;
        varying vec2 vUv;
        varying float vLayer;
        varying float vMark;
        void main() {
          if (hidden()) discard;
          vec3 color = texture(thumbs, vec3(vUv.x, 1.0 - vUv.y, floor(vLayer + 0.5))).rgb;
          vec2 edge = min(vUv, 1.0 - vUv) / fwidth(vUv);
          float border = 1.0 - smoothstep(vMark > 0.5 ? 2.0 : 0.6, vMark > 0.5 ? 3.0 : 1.6, min(edge.x, edge.y));
          color *= vMark > 0.5 ? 1.15 : 0.5;
          color = mix(color, vec3(vMark > 0.5 ? 1.0 : 0.3), border);
          gl_FragColor = vec4(color, -1.0);
        }`,
    }), count);
    this.cards.instanceMatrix.setUsage(DynamicDrawUsage);

    this.lines = new LineSegments(new BufferGeometry(), new ShaderMaterial({
      uniforms: { ...behind, unfolded: this.unfolded },
      ...OVERLAID,
      vertexShader: /* glsl */`
        ${GROWN}
        attribute float strength;
        attribute float order;
        varying float vStrength;
        void main() {
          vStrength = strength * grown(order);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */`
        ${HIDDEN}
        varying float vStrength;
        void main() {
          gl_FragColor = vec4(vec3(1.0), vStrength * (hidden() ? 0.12 : 1.0));
        }`,
    }));
    const paths = route(photos);
    const total = count * LINES + paths.length;
    const position = new BufferAttribute(new Float32Array(total * 3), 3);
    const strength = new BufferAttribute(new Float32Array(total), 1);
    const order = new BufferAttribute(new Float32Array(total), 1);
    for (let i = 0; i < count * LINES; i++) order.setX(i, Math.floor(i / LINES) / count);
    paths.forEach(({ at: p, order: turn }, i) => {
      order.setX(count * LINES + i, turn);
      position.setXYZ(count * LINES + i, p.x, p.y, p.z);
      strength.setX(count * LINES + i, 0.3);
    });
    this.lines.geometry.setAttribute('position', position);
    this.lines.geometry.setAttribute('strength', strength);
    this.lines.geometry.setAttribute('order', order);
    this.lines.frustumCulled = false;

    this.group.add(this.cards, this.lines);
    photos.forEach((_, i) => this.place(i));
    this.cards.computeBoundingSphere();
    this.group.visible = false;
  }

  /** Shows or hides the layer. Thumbnails load the first time it is shown. */
  setVisible(visible: boolean) {
    if (visible === this.wanted) return;
    this.wanted = visible;
    if (visible) this.group.visible = true;
    else this.hover(null);
    if (visible && !this.loading) {
      this.loading = true;
      const sheet = this.sheet ? this.loadSheet(this.sheet) : Promise.resolve(false);
      void sheet.then((done) => { if (!done) this.photos.forEach((photo, i) => void this.loadThumb(photo, i)); });
    }
    this.onChange();
  }

  /** Unfolds or folds away the layer. Gives false once there is nothing left to do. */
  step(passed: number): boolean {
    const { unfolded, wanted, group } = this;
    const end = wanted ? 1 : 0;
    if (unfolded.value === end) return false;
    const by = passed / (wanted ? UNFOLD_MS : -FOLD_MS);
    unfolded.value = Math.min(Math.max(unfolded.value + by, 0), 1);
    if (!unfolded.value) group.visible = false;
    return true;
  }

  mark(photo: Photo | null) {
    if (photo === this.marked) return;
    const changed = [this.marked, photo];
    this.marked = photo;
    this.refresh(changed);
  }

  hover(photo: Photo | null) {
    if (photo === this.hovered) return;
    const changed = [this.hovered, photo];
    this.hovered = photo;
    this.refresh(changed);
  }

  /** Hides cards the viewer is standing in, which would otherwise block the view. */
  hideNear(eye: Vector3) {
    const near = new Set<number>();
    this.photos.forEach((p, i) => { if (p.position.distanceTo(eye) < this.size * 2) near.add(i); });
    const changed = [...near].filter((i) => !this.hidden.has(i))
      .concat([...this.hidden].filter((i) => !near.has(i)));
    if (!changed.length) return;
    this.hidden = near;
    changed.forEach((i) => this.place(i));
    this.onChange();
  }

  /** The photo under the pointer, if any. */
  pick(raycaster: Raycaster): Photo | null {
    if (!this.wanted) return null;
    const hit = raycaster.intersectObject(this.cards, false).find((h) => !this.hidden.has(h.instanceId!));
    return hit ? this.photos[hit.instanceId!]! : null;
  }

  private refresh(changed: (Photo | null)[]) {
    for (const photo of changed) if (photo) this.place(this.photos.indexOf(photo));
    this.onChange();
  }

  private place(i: number) {
    const photo = this.photos[i]!;
    const lit = photo === this.marked || photo === this.hovered;
    const width = this.hidden.has(i) ? 0 : this.size * (photo === this.marked ? 1.35 : 1);
    const height = width / photo.aspect;
    const reach = height / 2 / Math.tan(photo.vfov / 2);
    const place = new Matrix4().compose(photo.position, photo.quaternion, new Vector3(1, 1, 1));
    const card = new Vector3(0, 0, -reach).applyMatrix4(place);
    this.cards.setMatrixAt(i, new Matrix4().compose(card, photo.quaternion, new Vector3(width, height, 1)));
    this.marks.setX(i, lit ? 1 : 0);
    this.marks.needsUpdate = true;
    this.cards.instanceMatrix.needsUpdate = true;

    const position = this.lines.geometry.getAttribute('position') as BufferAttribute;
    const strength = this.lines.geometry.getAttribute('strength') as BufferAttribute;
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy], corner) => {
      const at = i * LINES + corner * 2;
      const p = new Vector3(sx! * width / 2, sy! * height / 2, -reach).applyMatrix4(place);
      position.setXYZ(at, photo.position.x, photo.position.y, photo.position.z);
      position.setXYZ(at + 1, p.x, p.y, p.z);
      strength.setX(at, lit ? 1 : 0.28);
      strength.setX(at + 1, lit ? 1 : 0.28);
    });
    position.needsUpdate = true;
    strength.needsUpdate = true;
  }

  /** Reads all the thumbnails out of one picture. */
  private async loadSheet({ file, columns }: Sheet) {
    const image = new Image();
    image.src = file;
    if (!await image.decode().then(() => true, () => false)) return false;
    const [width, height] = [columns * THUMB.width, image.naturalHeight];
    const canvas = new OffscreenCanvas(width, THUMB.height);
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    const all = this.thumbs.image.data as Uint8Array;
    const row = THUMB.width * 4;
    for (let y = 0; y < height; y += THUMB.height) {
      context.drawImage(image, 0, y, width, THUMB.height, 0, 0, width, THUMB.height);
      const { data } = context.getImageData(0, 0, width, THUMB.height);
      for (let x = 0; x < columns; x++) {
        const layer = y / THUMB.height * columns + x;
        if (layer >= this.photos.length) break;
        for (let line = 0; line < THUMB.height; line++) {
          const from = (line * width + x * THUMB.width) * 4;
          all.set(data.subarray(from, from + row), layer * row * THUMB.height + line * row);
        }
      }
    }
    this.thumbs.needsUpdate = true;
    this.onChange();
    return true;
  }

  private async loadThumb(photo: Photo, layer: number) {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.src = photo.thumb;
    try {
      await image.decode();
    } catch {
      console.warn(`${photo.id}: thumbnail could not be loaded from ${photo.thumb}`);
      return;                                              // the card stays grey
    }
    const canvas = new OffscreenCanvas(THUMB.width, THUMB.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0, THUMB.width, THUMB.height);
    const { data } = context.getImageData(0, 0, THUMB.width, THUMB.height);
    (this.thumbs.image.data as Uint8Array).set(data, layer * data.length);
    this.thumbs.addLayerUpdate(layer);
    this.thumbs.needsUpdate = true;
    this.onChange();
  }
}
