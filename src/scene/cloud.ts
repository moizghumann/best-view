import {
  BufferGeometry, Frustum, GLBufferAttribute, Group, MathUtils, Matrix4, NoBlending, Points, ShaderMaterial, Sphere,
  Vector3, type PerspectiveCamera, type WebGLRenderer,
} from 'three';
import { BLOCKS, blockStart, LEVELS, STRIDE, type PackedCloud } from '../data/pack.ts';
import { PARTS, type Part, type Scan } from '../data/scan.ts';
import { FLOORS, LOOK_GLSL, type Look } from './look.ts';
import { BAND } from './sweep.ts';

/**
 * How one picture is taken. `perMetre` is how many pixels a metre fills one metre away. `apart` is
 * the least distance between neighbouring points, in pixels: any closer and some are left out.
 */
export interface Shot { camera: PerspectiveCamera; perMetre: number; apart: number; smallest: number }

const VERTEX = /* glsl */`
  ${LOOK_GLSL}
  attribute vec4 spot;
  uniform vec3 origin;
  uniform float unit;
  uniform float wide;
  uniform float perMetre;
  uniform vec2 widthLimits;
  uniform float isTower;
  uniform int start;
  varying vec4 vColor;

  /* A number between 0 and 1 for each point, the same in every frame. */
  float chance() {
    uint n = uint(gl_VertexID + start) * 2654435769u;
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
    if (replaced(world, chance())) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

    // The tower builds itself from the ground up: its points settle into place. Then the land comes
    // out of the dark from its foot.
    float past = isTower > 0.5
      ? (risen - world.y - chance() * 10.0) / 10.0
      : (spread - distance(world.xz, center.xz)) / 60.0 - chance() * 0.3;
    if (past <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float shown = 1.0 - pow(1.0 - min(past, 1.0), 3.0);
    world.y += (1.0 - shown) * 2.0 * isTower;

    vec4 seen = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * seen;
    gl_PointSize = clamp(wide * perMetre / -seen.z, widthLimits.x, widthLimits.y);
    vColor = vec4(colorOf(spot.w) * sqrt(shown), isTower);
  }
`;

const FRAGMENT = /* glsl */`
  varying vec4 vColor;
  void main() {
    vec2 off = gl_PointCoord - 0.5;
    if (dot(off, off) > 0.25) discard;
    gl_FragColor = vColor;
  }
`;

/** The width of a point, as a share of the distance to its neighbours, and its limits in metres. */
const COVER = 1.5;
const WIDTHS: Record<Part, [number, number]> = { tower: [0.0144, 0.12], surroundings: [0.03, 0.9] };
/** How much further apart than usual the points of a tile can lie, so that thin steel has no holes. */
const UNEVEN: Record<Part, number> = { tower: 1.2, surroundings: 1 };

interface Tile {
  /** Its own place on the graphics card, and where it starts in the cloud. */
  buffer: WebGLBuffer;
  start: number;
  count: number;
  sphere: Sphere;
  gap: number;
  /** Blocks on the graphics card, and levels that are on their way or there. */
  have: number;
  asked: number;
  /** Pixels between neighbouring points in the last still view, and whether it was drawn. */
  spread: number;
  away: number;
}

/** Runs of points to draw with one size. */
interface Batch { wide: number; tiles: Tile[]; counts: number[] }

/**
 * One cloud on the graphics card, in one buffer for each tile. Adding points to a buffer that is
 * being drawn can make the browser copy all of it first. In one buffer of 100 MB, that took the
 * view down to 15 frames a second for as long as points came in.
 */
class DrawnCloud {
  readonly tiles: Tile[];
  readonly group = new Group();
  private readonly gl: WebGL2RenderingContext;
  private readonly material: ShaderMaterial;
  private readonly look: Look;
  private readonly batches = new Map<number, Batch>();
  drawn = 0;

  constructor(cloud: PackedCloud, part: Part, first: Uint16Array, look: Look, renderer: WebGLRenderer) {
    this.look = look;
    const gl = this.gl = renderer.getContext() as WebGL2RenderingContext;

    let at = 0;
    this.tiles = cloud.tiles.map(({ start, count, center, radius, gap }) => {
      const size = blockStart(count, LEVELS[0][1]);
      const buffer = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, count * STRIDE * 2, gl.STATIC_DRAW);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, first, at * STRIDE, size * STRIDE);
      at += size;
      return {
        buffer, start, count, sphere: new Sphere(new Vector3(...center), radius), have: LEVELS[0][1], asked: 1,
        gap: MathUtils.clamp(gap * UNEVEN[part], WIDTHS[part][0] / COVER, WIDTHS[part][1] / COVER), spread: 1, away: Infinity,
      };
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    // Three.js gets the first tile to set things up with. Drawing then goes from tile to tile.
    const spots = new GLBufferAttribute(this.tiles[0]!.buffer, gl.UNSIGNED_SHORT, STRIDE, 2, this.tiles[0]!.count);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', spots as never);
    geometry.setAttribute('spot', spots as never);
    geometry.setDrawRange(0, 0);
    geometry.boundingSphere = new Sphere(new Vector3(...cloud.origin), Infinity);
    this.material = new ShaderMaterial({
      uniforms: {
        ...look,
        origin: { value: new Vector3(...cloud.origin) },
        unit: { value: cloud.unit },
        wide: { value: 1 },
        perMetre: { value: 1 },
        widthLimits: { value: [1, 16] },
        start: { value: 0 },
        isTower: { value: part === 'tower' ? 1 : 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      blending: NoBlending,
    });
    const points = new Points(geometry, this.material);
    points.frustumCulled = false;
    // Three.js has set everything up by now, so all that is left is to say which points.
    points.onAfterRender = (by) => this.draw(by as WebGLRenderer);
    this.group.add(points);
  }

  /** Adds a level that has arrived. */
  put(tile: Tile, level: number, data: Uint16Array) {
    const { gl } = this;
    const [from, to] = LEVELS[level]!;
    gl.bindBuffer(gl.ARRAY_BUFFER, tile.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, blockStart(tile.count, from) * STRIDE * 2, data);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    tile.have = to;
  }

  /** Whether the model stands in for a whole tile, so that none of its points needs a look. */
  private replaced({ center: { x, y, z }, radius }: Sphere): boolean {
    const { center, modelFront, modelReach } = this.look;
    if (y + radius + BAND > modelFront.value) return false;
    const out = Math.hypot(x - center.value.x, z - center.value.z) + radius;
    const storey = (at: number) => MathUtils.clamp(Math.floor(at), 0, FLOORS - 1);
    for (let at = storey(y - radius); at <= storey(y + radius); at++) {
      if (modelReach.value[at]! <= out) return false;
    }
    return true;
  }

  /** Chooses which points of which tiles to draw. */
  choose({ camera, perMetre, apart, smallest }: Shot, frustum: Frustum) {
    const { uniforms } = this.material;
    uniforms.perMetre!.value = perMetre;
    uniforms.widthLimits!.value = [smallest, 16 * smallest];
    this.batches.clear();
    this.drawn = 0;
    const eye = camera.position;
    for (const tile of this.tiles) {
      const { sphere, count, have, gap } = tile;
      const seen = frustum.intersectsSphere(sphere) && !this.replaced(sphere);
      const away = Math.max(sphere.center.distanceTo(eye) - sphere.radius, 0.5);
      const spread = gap * perMetre / away;
      tile.spread = spread;
      tile.away = seen ? away : Infinity;
      if (!seen) continue;
      // As many blocks as leave the points far enough apart, each point wider for the missing ones.
      const blocks = MathUtils.clamp(Math.ceil((spread / apart) ** 2 * BLOCKS), 1, have);
      // Points of nearly the same width are drawn together.
      const size = Math.round(Math.log2(gap * COVER * Math.sqrt(BLOCKS / blocks)) * 8);
      let batch = this.batches.get(size);
      if (!batch) this.batches.set(size, batch = { wide: 2 ** (size / 8), tiles: [], counts: [] });
      const length = blockStart(count, blocks);
      batch.tiles.push(tile);
      batch.counts.push(length);
      this.drawn += length;
    }
  }

  private draw(renderer: WebGLRenderer) {
    const { gl, batches, material } = this;
    if (!batches.size) return;
    // The type definitions leave out the program a material was compiled to.
    const { currentProgram } = renderer.properties.get(material) as { currentProgram: {
      getUniforms(): { map: Record<string, { addr: WebGLUniformLocation }> };
      getAttributes(): Record<string, { location: number }>;
    } };
    const { wide: width, start: first } = currentProgram.getUniforms().map;
    const { location } = currentProgram.getAttributes().spot!;
    for (const { wide, tiles, counts } of batches.values()) {
      gl.uniform1f(width!.addr, wide);
      tiles.forEach(({ buffer, start }, i) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.vertexAttribPointer(location, STRIDE, gl.UNSIGNED_SHORT, false, STRIDE * 2, 0);
        gl.uniform1i(first!.addr, start);
        gl.drawArrays(gl.POINTS, 0, counts[i]!);
      });
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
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

  /** Whether nothing is being fetched, because it is all there or nothing needs it. */
  get idle() { return !this.busy && !this.arrived.length; }

  /** Gets ready for one picture, which also decides what to fetch next. */
  choose(shot: Shot) {
    const { camera } = shot;
    this.frustum.setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const part of PARTS) this.parts[part].choose(shot, this.frustum);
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
