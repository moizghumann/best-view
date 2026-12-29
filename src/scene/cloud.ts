import {
  BufferGeometry, Frustum, GLBufferAttribute, Group, MathUtils, Matrix4, NoBlending, Points, ShaderMaterial, Sphere,
  Vector3, type PerspectiveCamera, type WebGLRenderer,
} from 'three';
import { BLOCKS, blockStart, LEVELS, STRIDE, type PackedCloud } from '../data/pack.ts';
import { PARTS, type Part, type Scan } from '../data/scan.ts';
import { LOOK_GLSL, type Look } from './look.ts';

/**
 * How one picture is taken. `perMetre` is how many pixels a metre fills one metre away. `apart` is
 * the least distance between neighbouring points, in pixels: any closer and some are left out.
 * `turn` counts pictures, and each turn draws other points, so that several together show them all.
 */
export interface Shot { camera: PerspectiveCamera; perMetre: number; apart: number; smallest: number; turn: number }

const VERTEX = /* glsl */`
  ${LOOK_GLSL}
  attribute vec4 spot;
  uniform vec3 origin;
  uniform float unit;
  uniform float wide;
  uniform float perMetre;
  uniform vec2 widthLimits;
  uniform float isTower;
  varying vec4 vColor;

  /* A number between 0 and 1 for each point, the same in every frame. */
  float chance(uint salt) {
    uint n = uint(gl_VertexID) * 2654435769u + salt * 1013904223u;
    n = (n ^ (n >> 15)) * 2246822519u;
    return float((n ^ (n >> 13)) >> 8) / 16777216.0;
  }

  vec3 colorOf(float bits) {
    float light = floor(bits / 256.0);
    vec2 steps = vec2(floor(mod(bits, 256.0) / 16.0), mod(bits, 16.0));
    vec2 t = (steps - 7.5) / 7.5;
    vec2 tint = t * abs(t) * 128.0;
    return clamp(vec3(light + tint.x - tint.y, light + tint.y, light - tint.x - tint.y) / 255.0, 0.0, 1.0);
  }

  void main() {
    vec3 world = origin + spot.xyz * unit;
    float glow = 0.0;
    float size = wide;
    if (replaced(world)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

    if (reveal < 20.0) {
      // Everything starts as dust turning around the tower's place, and settles into what it is:
      // the tower from the ground up, then the land, outwards from its foot.
      float a = chance(1u);
      float wait = isTower > 0.5
        ? world.y / towerHeight * 1.5
        : 0.9 + distance(world.xz, center.xz) / 250.0 * 1.9;
      float t = clamp((reveal - wait - a * 0.5) / 1.5, 0.0, 1.0);
      float loose = pow(1.0 - t, 3.0);
      if (loose > 0.0) {
        float b = chance(2u);
        vec3 out_ = world - center;
        float angle = loose * (1.1 + b * 1.6);
        float c = cos(angle), s = sin(angle);
        out_.xz = mat2(c, s, -s, c) * out_.xz * (1.0 + loose * (isTower > 0.5 ? b * 5.0 : b * 0.35));
        out_.y += loose * (isTower > 0.5 ? (a - 0.35) * 26.0 : a * a * 34.0);
        world = center + out_;
        glow = smoothstep(0.0, 0.12, loose) * (1.0 - loose * 0.8) * 0.42;
        size *= 1.0 - loose * 0.55;
        // Before its turn a point is a faint speck, and only some of them show.
        if (t <= 0.0 && b > 0.12 + reveal * 0.05) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
      }
    }
    if (stir > 0.0) {
      // Where the 3D model takes over, points lift off as it comes past.
      float near = exp(-abs(world.y - modelFront) * 0.55) * stir * step(distance(world.xz, center.xz), modelReach);
      vec3 out_ = vec3(world.xz - center.xz, 0.0).xzy;
      world += (normalize(out_ + 1e-4) * (chance(3u) * 2.2) + vec3(0.0, chance(4u) * 1.8, 0.0)) * near * near;
      glow = max(glow, near * 0.55);
    }

    vec4 seen = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * seen;
    gl_PointSize = clamp(size * perMetre / -seen.z, widthLimits.x, widthLimits.y);
    vColor = vec4(colorOf(spot.w), tag(isTower, glow));
  }
`;

const fragment = (round: boolean) => /* glsl */`
  varying vec4 vColor;
  void main() {
    ${round ? 'vec2 off = gl_PointCoord - 0.5; if (dot(off, off) > 0.25) discard;' : ''}
    gl_FragColor = vColor;
  }
`;

/** Points smaller than this many pixels are drawn square, which is quicker and looks the same. */
const ROUND = 3;
/** The width of a point, as a share of the distance to its neighbours, and its limits in metres. */
const COVER = 1.55;
const WIDTHS: Record<Part, [number, number]> = { tower: [0.016, 0.16], surroundings: [0.03, 0.9] };

interface Tile {
  start: number;
  count: number;
  sphere: Sphere;
  gap: number;
  /** Blocks on the graphics card, and levels that are on their way or there. */
  have: number;
  asked: number;
  /** Pixels between neighbouring points in the last still view, and whether it was in view. */
  spread: number;
  away: number;
}

/** Runs of points to draw with one size and one shape. */
interface Batch { wide: number; starts: number[]; counts: number[] }

/** One cloud, in one buffer on the graphics card, drawn with a handful of calls. */
class DrawnCloud {
  readonly tiles: Tile[];
  readonly group = new Group();
  private readonly gl: WebGL2RenderingContext;
  private readonly buffer: WebGLBuffer;
  private readonly many: WEBGL_multi_draw | null;
  private readonly materials: ShaderMaterial[];
  private readonly batches: Map<number, Batch>[] = [new Map(), new Map()];
  drawn = 0;

  constructor(cloud: PackedCloud, part: Part, first: Uint16Array, look: Look, renderer: WebGLRenderer) {
    const gl = this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.many = gl.getExtension('WEBGL_multi_draw');
    this.buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, cloud.count * STRIDE * 2, gl.STATIC_DRAW);

    let at = 0;
    this.tiles = cloud.tiles.map(({ start, count, center, radius, gap }) => {
      const size = blockStart(count, LEVELS[0][1]);
      gl.bufferSubData(gl.ARRAY_BUFFER, start * STRIDE * 2, first, at * STRIDE, size * STRIDE);
      at += size;
      return {
        start, count, sphere: new Sphere(new Vector3(...center), radius), have: LEVELS[0][1], asked: 1,
        gap: MathUtils.clamp(gap, WIDTHS[part][0] / COVER, WIDTHS[part][1] / COVER), spread: 1, away: Infinity,
      };
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    const spots = new GLBufferAttribute(this.buffer, gl.UNSIGNED_SHORT, STRIDE, 2, cloud.count);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', spots as never);
    geometry.setAttribute('spot', spots as never);
    geometry.setDrawRange(0, 0);
    geometry.boundingSphere = new Sphere(new Vector3(...cloud.origin), Infinity);
    this.materials = [false, true].map((round) => new ShaderMaterial({
      uniforms: {
        ...look,
        origin: { value: new Vector3(...cloud.origin) },
        unit: { value: cloud.unit },
        wide: { value: 1 },
        perMetre: { value: 1 },
        widthLimits: { value: [1, 16] },
        isTower: { value: part === 'tower' ? 1 : 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: fragment(round),
      blending: NoBlending,
    }));
    this.materials.forEach((material, shape) => {
      const points = new Points(geometry, material);
      points.frustumCulled = false;
      points.renderOrder = shape;
      // Three.js has set everything up by now, so all that is left is to say which points.
      points.onAfterRender = (by) => this.draw(by as WebGLRenderer, material, this.batches[shape]!);
      this.group.add(points);
    });
  }

  /** Adds a level that has arrived. */
  put(tile: Tile, level: number, data: Uint16Array) {
    const { gl } = this;
    const [from, to] = LEVELS[level]!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, (tile.start + blockStart(tile.count, from)) * STRIDE * 2, data);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    tile.have = to;
  }

  /** Chooses which points of which tiles to draw. */
  choose({ camera, perMetre, apart, smallest, turn }: Shot, frustum: Frustum, still: boolean) {
    for (const { uniforms } of this.materials) {
      uniforms.perMetre!.value = perMetre;
      uniforms.widthLimits!.value = [smallest, 24 * smallest];
    }
    for (const batch of this.batches) batch.clear();
    this.drawn = 0;
    const eye = camera.position;
    for (const tile of this.tiles) {
      const { sphere, start, count, have, gap } = tile;
      const seen = frustum.intersectsSphere(sphere);
      const away = Math.max(sphere.center.distanceTo(eye) - sphere.radius, 0.5);
      const spread = gap * perMetre / away;
      if (still) {
        tile.spread = spread;
        tile.away = seen ? away : Infinity;
      }
      if (!seen) continue;
      // Half as many blocks each time, while the points left are still close enough together.
      let blocks = have;
      while (blocks > 1 && spread * Math.sqrt(BLOCKS / blocks * 2) <= apart) blocks /= 2;
      const from = turn % (have / blocks) * blocks;
      const wide = gap * COVER * Math.sqrt(BLOCKS / blocks);
      // Points of nearly the same width are drawn together.
      const size = Math.round(Math.log2(wide) * 4);
      const batches = this.batches[2 ** (size / 4) * perMetre / away > ROUND ? 1 : 0]!;
      let batch = batches.get(size);
      if (!batch) batches.set(size, batch = { wide: 2 ** (size / 4), starts: [], counts: [] });
      const first = blockStart(count, from);
      const length = blockStart(count, from + blocks) - first;
      batch.starts.push(start + first);
      batch.counts.push(length);
      this.drawn += length;
    }
  }

  private draw(renderer: WebGLRenderer, material: ShaderMaterial, batches: Map<number, Batch>) {
    if (!batches.size) return;
    const { gl, many } = this;
    // The type definitions leave out the program a material was compiled to.
    const { currentProgram } = renderer.properties.get(material) as { currentProgram: { getUniforms(): { map: Record<string, { addr: WebGLUniformLocation }> } } };
    const { addr } = currentProgram.getUniforms().map.wide!;
    for (const { wide, starts, counts } of batches.values()) {
      gl.uniform1f(addr, wide);
      if (many) many.multiDrawArraysWEBGL(gl.POINTS, starts, 0, counts, 0, starts.length);
      else starts.forEach((start, i) => gl.drawArrays(gl.POINTS, start, counts[i]!));
    }
  }
}

/** Levels being fetched at once, and bytes handed to the graphics card in one frame. */
const AT_ONCE = 8;
const PER_FRAME = 3e6;
/** A still view asks for points until neighbours are this many pixels apart. */
const SHARP = 0.75;

export class CloudView {
  readonly group = new Group();
  readonly count: number;
  private readonly scan: Scan;
  private readonly parts: Record<Part, DrawnCloud>;
  private readonly frustum = new Frustum();
  private readonly arrived: { part: Part; tile: Tile; level: number; data: Uint16Array }[] = [];
  private busy = 0;
  /** Also fetch what no view has asked for yet, once everything in view is there. */
  eager = true;

  constructor(scan: Scan, look: Look, renderer: WebGLRenderer) {
    this.scan = scan;
    this.count = scan.clouds.tower.count + scan.clouds.surroundings.count;
    const draw = (part: Part) => new DrawnCloud(scan.clouds[part], part, scan.first[part], look, renderer);
    this.parts = { tower: draw('tower'), surroundings: draw('surroundings') };
    this.group.add(...PARTS.map((part) => this.parts[part].group));
  }

  /** How many points the last picture used. */
  get drawn() { return this.parts.tower.drawn + this.parts.surroundings.drawn; }

  /** Gets ready for one picture. `still` pictures also decide what to fetch next. */
  choose(shot: Shot, still = true) {
    const { camera } = shot;
    this.frustum.setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const part of PARTS) this.parts[part].choose(shot, this.frustum, still);
  }

  /** Adds what has arrived, and asks for more where the view needs it most. Gives true for news. */
  stream(): boolean {
    let bytes = 0;
    while (this.arrived.length && bytes < PER_FRAME) {
      const { part, tile, level, data } = this.arrived.shift()!;
      this.parts[part].put(tile, level, data);
      bytes += data.byteLength;
    }
    while (this.busy < AT_ONCE && this.ask());
    return bytes > 0;
  }

  /** Fetches the level that would help the most. Gives false when there is nothing left to ask for. */
  private ask(): boolean {
    let best: { part: Part; at: number; tile: Tile } | null = null;
    let most = 0;
    for (const part of PARTS) {
      this.parts[part].tiles.forEach((tile, at) => {
        // One level after the other: a tile is only as good as its blocks without a gap.
        if (tile.asked >= LEVELS.length || tile.have < LEVELS[tile.asked - 1]![1]) return;
        // How far apart the points are now, in pixels, against how far they may be.
        const now = tile.spread * Math.sqrt(BLOCKS / LEVELS[tile.asked - 1]![1]);
        const wanted = tile.away < Infinity && now > SHARP;
        if (!wanted && !this.eager) return;
        const score = (wanted ? 1e6 : 1) * now * (part === 'tower' ? 3 : 1);
        if (score > most) [best, most] = [{ part, at, tile }, score];
      });
    }
    if (!best) return false;
    const { part, at, tile } = best as { part: Part; at: number; tile: Tile };
    const level = tile.asked++;
    this.busy++;
    this.scan.load(part, at, level).then((data) => { this.arrived.push({ part, tile, level, data }); }, (error: Error) => {
      console.warn(`${error.message} The view stays coarser there.`);
      tile.asked = LEVELS.length;
    }).finally(() => { this.busy--; });
    return true;
  }
}
