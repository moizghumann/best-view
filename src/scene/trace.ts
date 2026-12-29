import { BufferAttribute, BufferGeometry, Group, LineSegments, Points, ShaderMaterial, type IUniform } from 'three';
import type { Photo } from '../data/poses.ts';
import { HIDDEN, OVERLAID, route, type Behind } from './captures.ts';

/** The share of all photos over which a fresh one fades to the brightness of the rest. */
const FRESH = 0.035;

const DRAWN = /* glsl */`
  attribute float order;
  uniform float flown;
  uniform float bright;
  uniform float ratio;
  float fresh() { return 1.0 - smoothstep(0.0, ${FRESH}, flown - order); }
  bool ahead() { return order >= flown; }
`;

/** The flights as the opening shows them: a point of light for each photo, in the order they were taken. */
export class Trace {
  readonly group = new Group();
  private readonly flown: IUniform<number> = { value: 0 };
  readonly bright: IUniform<number> = { value: 1 };
  /** Pixels of the picture to a pixel of the page. */
  readonly ratio: IUniform<number> = { value: 1 };

  constructor(photos: Photo[], behind: Behind) {
    const uniforms = { ...behind, flown: this.flown, bright: this.bright, ratio: this.ratio };
    const geometry = (spots: { at: { toArray(): number[] }; order: number }[]) => new BufferGeometry()
      .setAttribute('position', new BufferAttribute(new Float32Array(spots.flatMap(({ at }) => at.toArray())), 3))
      .setAttribute('order', new BufferAttribute(new Float32Array(spots.map(({ order }) => order)), 1));
    const dots = new Points(geometry(photos.map(({ position }, i) => ({ at: position, order: i / photos.length }))), new ShaderMaterial({
      ...OVERLAID,
      uniforms,
      vertexShader: /* glsl */`
        ${DRAWN}
        varying float vStrength;
        void main() {
          gl_Position = ahead() ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          float near = clamp(60.0 / gl_Position.w, 0.7, 2.0);
          gl_PointSize = ratio * (3.0 * near + 3.5 * fresh()) + 1.0;
          vStrength = bright * mix(0.8, 1.0, fresh());
        }`,
      fragmentShader: /* glsl */`
        ${HIDDEN}
        varying float vStrength;
        void main() {
          float off = length(gl_PointCoord - 0.5);
          float edge = 1.0 - smoothstep(0.5 - fwidth(gl_PointCoord.x) * 1.2, 0.5, off);
          if (edge <= 0.0) discard;
          gl_FragColor = vec4(vec3(1.0), vStrength * edge * (hidden() ? 0.12 : 1.0));
        }`,
    }));
    const lines = new LineSegments(geometry(route(photos)), new ShaderMaterial({
      ...OVERLAID,
      uniforms,
      vertexShader: /* glsl */`
        ${DRAWN}
        varying float vStrength;
        void main() {
          gl_Position = ahead() ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          vStrength = bright * mix(0.3, 0.9, fresh());
        }`,
      fragmentShader: /* glsl */`
        ${HIDDEN}
        varying float vStrength;
        void main() { gl_FragColor = vec4(vec3(1.0), vStrength * (hidden() ? 0.12 : 1.0)); }`,
    }));
    dots.frustumCulled = lines.frustumCulled = false;
    this.group.add(lines, dots);
  }

  /** Draws a share of the flights, from 0 to 1. At the end even the last photo has faded to the rest. */
  draw(share: number) { this.flown.value = share * (1 + FRESH); }

  dispose() {
    for (const part of this.group.children as Points<BufferGeometry, ShaderMaterial>[]) {
      part.geometry.dispose();
      part.material.dispose();
    }
    this.group.removeFromParent();
  }
}
