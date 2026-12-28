import {
  Color, ConeGeometry, CylinderGeometry, DataArrayTexture, DoubleSide, DynamicDrawUsage, Group,
  InstancedBufferAttribute, InstancedMesh, LinearFilter, Matrix4, MeshBasicMaterial, PlaneGeometry,
  Raycaster, RGBAFormat, ShaderMaterial, SRGBColorSpace, UnsignedByteType, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Photo } from '../data/poses.ts';
import { cardWidth } from './framing.ts';

const THUMB = { width: 192, height: 128 };
const POINTER = new Color('#16242d');
const MARKED = new Color('#ffd21a');

/**
 * Every photo, drawn where it was taken and turned the way the camera was turned, with an arrow
 * showing where it points. All cards share one draw call and all arrows another.
 */
export class Captures {
  readonly group = new Group();
  private readonly photos: Photo[];
  private readonly size: number;
  private readonly cards: InstancedMesh<PlaneGeometry, ShaderMaterial>;
  private readonly arrows: InstancedMesh;
  private readonly thumbs: DataArrayTexture;
  private readonly marks: InstancedBufferAttribute;
  private readonly onChange: () => void;
  private hidden = new Set<number>();
  private marked: Photo | null = null;
  private hovered: Photo | null = null;
  private loading = false;

  constructor(photos: Photo[], onChange: () => void) {
    this.photos = photos;
    this.onChange = onChange;
    this.size = cardWidth(photos);
    const count = photos.length;

    const pixels = new Uint8Array(THUMB.width * THUMB.height * 4 * count).fill(200);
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
      uniforms: { thumbs: { value: this.thumbs }, marked: { value: MARKED } },
      vertexShader: /* glsl */`
        attribute float layer;
        attribute float mark;
        varying vec2 vUv;
        varying float vLayer;
        varying float vMark;
        void main() {
          vUv = uv;
          vLayer = layer;
          vMark = mark;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */`
        precision highp sampler2DArray;
        uniform sampler2DArray thumbs;
        uniform vec3 marked;
        varying vec2 vUv;
        varying float vLayer;
        varying float vMark;
        void main() {
          vec3 color = texture(thumbs, vec3(vUv.x, 1.0 - vUv.y, floor(vLayer + 0.5))).rgb;
          vec2 edge = min(vUv, 1.0 - vUv) * vec2(1.5, 1.0);
          float border = step(min(edge.x, edge.y), vMark > 0.5 ? 0.08 : 0.03);
          color = mix(color, vMark > 0.5 ? marked : vec3(1.0), border);
          gl_FragColor = vec4(color, 1.0);
          #include <colorspace_fragment>
        }`,
    }), count);

    const stem = new CylinderGeometry(0.018, 0.018, 0.9, 6).translate(0, 0.45, 0);
    const head = new ConeGeometry(0.07, 0.24, 10).translate(0, 1.02, 0);
    this.arrows = new InstancedMesh(
      mergeGeometries([stem, head]).rotateX(-Math.PI / 2), new MeshBasicMaterial(), count);

    for (const mesh of [this.cards, this.arrows]) {
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      this.group.add(mesh);
    }
    photos.forEach((_, i) => this.place(i));
    this.cards.computeBoundingSphere();
    this.arrows.computeBoundingSphere();
    this.group.visible = false;
  }

  /** Shows or hides the layer. Thumbnails load the first time it is shown. */
  setVisible(visible: boolean) {
    this.group.visible = visible;
    if (!visible) this.hovered = null;
    if (visible && !this.loading) {
      this.loading = true;
      this.photos.forEach((photo, i) => this.loadThumb(photo, i));
    }
    this.onChange();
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
    this.photos.forEach((p, i) => { if (p.position.distanceTo(eye) < this.size) near.add(i); });
    const changed = [...near].filter((i) => !this.hidden.has(i))
      .concat([...this.hidden].filter((i) => !near.has(i)));
    if (!changed.length) return;
    this.hidden = near;
    changed.forEach((i) => this.place(i));
    this.onChange();
  }

  /** The photo under the pointer, if any. */
  pick(raycaster: Raycaster): Photo | null {
    if (!this.group.visible) return null;
    const hit = raycaster.intersectObjects([this.cards, this.arrows], false)
      .find((h) => !this.hidden.has(h.instanceId!));
    return hit ? this.photos[hit.instanceId!]! : null;
  }

  private refresh(changed: (Photo | null)[]) {
    for (const photo of changed) if (photo) this.place(this.photos.indexOf(photo));
    this.onChange();
  }

  private place(i: number) {
    const photo = this.photos[i]!;
    const strong = photo === this.marked;
    const lit = strong || photo === this.hovered;
    const width = this.hidden.has(i) ? 0 : this.size * (strong ? 1.35 : 1);
    const matrix = new Matrix4();
    this.cards.setMatrixAt(i, matrix.compose(
      photo.position, photo.quaternion, new Vector3(width, width / photo.aspect, 1)));
    this.arrows.setMatrixAt(i, matrix.compose(
      photo.position, photo.quaternion, new Vector3(width, width, width)));
    this.arrows.setColorAt(i, lit ? MARKED : POINTER);
    this.marks.setX(i, lit ? 1 : 0);
    this.marks.needsUpdate = true;
    this.cards.instanceMatrix.needsUpdate = true;
    this.arrows.instanceMatrix.needsUpdate = true;
    this.arrows.instanceColor!.needsUpdate = true;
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
