import { BufferAttribute, BufferGeometry, Group, MathUtils, Points, ShaderMaterial, type Vector3 } from 'three';
import { readPly, type Points as Cloud } from '../data/ply.ts';
import { Solid } from '../match/solid.ts';
import { withoutStrays } from '../match/strays.ts';
import { LOOK_GLSL, type Look } from './look.ts';
import { sketchTower } from './sketch.ts';

export interface Clouds { tower: Cloud; surroundings: Cloud }

async function load(url: string, onBytes: (got: number, of: number) => void): Promise<Cloud> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`The point cloud could not be loaded from ${url}.`);
  const size = Number(response.headers.get('content-length'));
  onBytes(0, size);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const reader = response.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    parts.push(part.value);
    onBytes(part.value.length, 0);
  }
  return readPly(new Uint8Array(await new Blob(parts).arrayBuffer()));
}

/** The reconstructed tower and what stands around it. */
export async function loadClouds(
  model: { tower: string; surroundings: string }, onProgress: (share: number) => void,
): Promise<Clouds> {
  let [got, of] = [0, 0];
  const count = (more: number, size: number) => {
    got += more;
    of += size;
    if (of) onProgress(Math.min(got / of, 1));
  };
  const [tower, surroundings] = await Promise.all([load(model.tower, count), load(model.surroundings, count)]);
  return { tower: withoutStrays(tower), surroundings: withoutStrays(surroundings) };
}

export const standInClouds = (center: Vector3, height: number): Clouds => sketchTower(center, height);

export const solidOf = ({ tower, surroundings }: Clouds, center: Vector3): Solid => new Solid([
  { xyz: tower.xyz, cell: 1, least: tower.xyz.length > 3e6 ? 6 : 1 },
  { xyz: surroundings.xyz, cell: 1.5, least: surroundings.xyz.length > 3e6 ? 3 : 1 },
], tower.xyz, center);

/** Where the land should start to darken and where it should be gone, so that it has no torn edge. */
export function edgeOf(xyz: Float32Array, center: Vector3): [start: number, end: number] {
  const away: number[] = [];
  for (let i = 0; i < xyz.length; i += 3 * 97) away.push(Math.hypot(xyz[i]! - center.x, xyz[i + 2]! - center.z));
  away.sort((a, b) => a - b);
  const at = (share: number) => away[Math.floor((away.length - 1) * share)] ?? 100;
  return [at(0.78), at(0.995) + 1];
}

const VERTEX = /* glsl */`
  ${LOOK_GLSL}
  attribute vec4 paint;
  uniform float width;
  uniform float perMetre;
  uniform vec2 widthLimits;
  uniform float swell;
  uniform float isTower;
  varying vec3 vColor;

  void main() {
    vec3 world = position;
    // The tower draws itself from the ground up, then the land spreads out from its foot.
    float wait = isTower > 0.5
      ? position.y / towerHeight * 1.3
      : 0.7 + distance(position.xz, center.xz) / 250.0 * 2.4;
    float shown = clamp((reveal - wait - paint.a * 0.35) / 0.55, 0.0, 1.0);
    shown = 1.0 - pow(1.0 - shown, 3.0);
    world.y -= (1.0 - shown) * 2.0;

    vec4 seen = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * seen;
    float sparse = isTower > 0.5 ? 1.0 : 1.0 + distance(position.xz, center.xz) / 110.0;
    gl_PointSize = clamp(width * sparse * swell * perMetre / -seen.z, widthLimits.x, widthLimits.y);
    if (shown <= 0.0 || replaced(position)) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vColor = lookAt(toLinear(paint.rgb), position, isTower) * mix(2.2, 1.0, shown) * shown + edge(position);
  }
`;

const FRAGMENT = /* glsl */`
  varying vec3 vColor;
  void main() {
    vec2 off = gl_PointCoord - 0.5;
    if (dot(off, off) > 0.25) discard;
    gl_FragColor = vec4(vColor, 1.0);
  }
`;

/** One cloud. Its points are in random order, so drawing fewer of them thins it evenly. */
class DrawnCloud {
  readonly points: Points<BufferGeometry, ShaderMaterial>;
  private readonly count: number;

  constructor({ xyz, rgb }: Cloud, look: Look, isTower: boolean, width: number) {
    this.count = xyz.length / 3;
    const paint = new Uint8Array(this.count * 4);
    for (let i = 0; i < this.count; i++) {
      paint[i * 4] = rgb[i * 3]!;
      paint[i * 4 + 1] = rgb[i * 3 + 1]!;
      paint[i * 4 + 2] = rgb[i * 3 + 2]!;
      paint[i * 4 + 3] = (i * 157) & 255;                  // a different wait for each point
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(xyz, 3));
    geometry.setAttribute('paint', new BufferAttribute(paint, 4, true));
    this.points = new Points(geometry, new ShaderMaterial({
      uniforms: {
        ...look,
        width: { value: width },
        perMetre: { value: 1 },
        widthLimits: { value: [1, 16] },
        swell: { value: 1 },
        isTower: { value: isTower ? 1 : 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
    }));
    this.points.frustumCulled = false;
  }

  /** `share` of the points, each wider to make up for the missing ones. */
  thin(share: number) {
    this.points.geometry.setDrawRange(0, Math.ceil(this.count * share));
    this.points.material.uniforms.swell!.value = 1 / Math.sqrt(share);
  }

  scale(perMetre: number, pixelRatio: number) {
    const { uniforms } = this.points.material;
    uniforms.perMetre!.value = perMetre;
    uniforms.widthLimits!.value = [pixelRatio, 16 * pixelRatio];
  }
}

/** Metres between neighbouring points on a surface, judged from how many there are. */
const spacing = (points: number, squareMetres: number) => Math.sqrt(squareMetres / Math.max(points, 1));

export class CloudView {
  readonly group = new Group();
  readonly count: number;
  private readonly parts: DrawnCloud[];

  constructor({ tower, surroundings }: Clouds, look: Look) {
    const [near, far] = [tower.xyz.length / 3, surroundings.xyz.length / 3];
    this.count = near + far;
    this.parts = [
      new DrawnCloud(tower, look, true, MathUtils.clamp(spacing(near, 900) * 1.5, 0.025, 0.16)),
      new DrawnCloud(surroundings, look, false, Math.min(spacing(far, 90_000) * 1.6, 0.6)),
    ];
    this.group.add(...this.parts.map((part) => part.points));
  }

  thin(share: number) { this.parts.forEach((part) => part.thin(share)); }

  scale(perMetre: number, pixelRatio: number) {
    this.parts.forEach((part) => part.scale(perMetre, pixelRatio));
  }
}
