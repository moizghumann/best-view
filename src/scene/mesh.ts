import {
  Box3, Color, DoubleSide, Group, Mesh, NoBlending, ShaderMaterial, SRGBColorSpace, Vector3,
  type MeshStandardMaterial, type Texture,
} from 'three';
import { FLOORS, type Look } from './look.ts';
import { BAND } from './sweep.ts';

/** A model to draw in place of the points, and how far out it replaces them at each height. */
export interface Model { scene: Group; reach: number[] }

const VERTEX = /* glsl */`
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vNormal;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormal = mat3(modelMatrix) * normal;
    gl_Position = projectionMatrix * viewMatrix * world;
  }`;

/** What the light pass expects: a plain colour as the eye sees it, and whether it is the tower. */
const FINISH = /* glsl */`
  vec4 finish(vec3 color, float ofTower) {
    return vec4(pow(max(color, 0.0), vec3(1.0 / 2.4)) * 1.055 - 0.055, ofTower);
  }`;

/** Leaves out what another way of drawing shows, with a grain where the two meet. */
const SHARE = /* glsl */`
  uniform float modelFront;
  uniform float scanFront;
  float heightHere(float y) {
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    return y + (grain - 0.5) * ${BAND.toFixed(1)};
  }`;

/** The photos already hold the light and shadow, so a scanned model is drawn with none of its own. */
const scanned = (map: Texture | null, look: Look, reach: number) => new ShaderMaterial({
  side: DoubleSide,
  blending: NoBlending,
  uniforms: { center: look.center, modelFront: look.modelFront, scanFront: look.scanFront, reach: { value: reach }, map: { value: map }, plain: { value: map ? 0 : 1 } },
  vertexShader: VERTEX,
  fragmentShader: /* glsl */`
    ${FINISH}
    uniform sampler2D map;
    ${SHARE}
    uniform float plain;
    uniform float reach;
    uniform vec3 center;
    varying vec2 vUv;
    varying vec3 vWorld;
    void main() {
      float out_ = distance(vWorld.xz, center.xz);
      if (heightHere(vWorld.y) > min(modelFront, scanFront) || out_ > reach) discard;
      vec3 color = mix(texture2D(map, vUv).rgb, vec3(0.35), plain);
      float onTower = 1.0 - smoothstep(6.0, 9.0, out_);
      gl_FragColor = finish(color, step(0.5, onTower * smoothstep(1.5, 3.0, vWorld.y)));
    }`,
});

/** Low in the east, where it stood when the photos were taken. */
const SUN = new Vector3(0.88, 0.4, 0.3).normalize();

/** How each material of the clean model looks: its colour, and how sharply it shines. */
const FINISHES: Record<string, { color: number; shine: number }> = {
  steel: { color: 0xa3a39c, shine: 0.35 },
  galvanised: { color: 0xb6b7b1, shine: 0.5 },
  plate: { color: 0xa8a8a1, shine: 0.35 },
  cable: { color: 0x2b2d2f, shine: 0.25 },
  panel: { color: 0xeeeeea, shine: 0.15 },
  radio: { color: 0xc6c8c6, shine: 0.2 },
};

/** The clean model has no photo on it, so it gets a low sun, a bright sky and a little shine. */
const lit = ({ name, color: own }: MeshStandardMaterial, look: Look) => {
  const known = FINISHES[name.toLowerCase()];
  return new ShaderMaterial({
    side: DoubleSide,
    blending: NoBlending,
    uniforms: {
      modelFront: look.modelFront,
      scanFront: look.scanFront,
      color: { value: known ? new Color(known.color) : own },
      shine: { value: known?.shine ?? 0.25 },
      sun: { value: SUN },
    },
    vertexShader: VERTEX,
    fragmentShader: /* glsl */`
      ${FINISH}
      uniform vec3 color;
      uniform float shine;
      ${SHARE}
      uniform vec3 sun;
      varying vec3 vWorld;
      varying vec3 vNormal;
      void main() {
        float height = heightHere(vWorld.y);
        if (height > modelFront || height < scanFront) discard;
        vec3 toEye = normalize(cameraPosition - vWorld);
        vec3 n = normalize(vNormal);
        if (dot(n, toEye) < 0.0) n = -n;
        float key = max(dot(n, sun), 0.0);
        float sky = 0.5 + 0.5 * n.y;
        float edge = pow(1.0 - max(dot(n, toEye), 0.0), 4.0);
        float glint = pow(max(dot(n, normalize(sun + toEye)), 0.0), 40.0) * shine;
        vec3 light = vec3(1.0, 0.9, 0.74) * key * 1.45 + mix(vec3(0.13, 0.12, 0.11), vec3(0.40, 0.43, 0.47), sky);
        gl_FragColor = finish(color * light + vec3(glint + edge * shine * 0.18), 1.0);
      }`,
  });
};

/** Metres around the clean model in which points give way to it. */
const MARGIN = 0.35;
/** Nothing but the tower stands higher than this, so any other point up there is a stray. */
const TREETOPS = 14;
const STRAYS = 9;

/** How far out the clean model stands at each metre of height. The ground keeps its points. */
export function outline(scene: Group, center: Vector3): number[] {
  const far = new Array<number>(FLOORS).fill(0);
  const [at, a, b] = [new Vector3(), new Vector3(), new Vector3()];
  scene.updateMatrixWorld(true);
  scene.traverse((part) => {
    if (!(part instanceof Mesh)) return;
    const { index, attributes: { position } } = part.geometry;
    const corner = (i: number, to: Vector3) => to.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(part.matrixWorld);
    const count = index ? index.count : position.count;
    for (let i = 0; i < count; i++) {
      // A long bar passes heights at which it has no corner, so walk along each side.
      corner(i, a);
      corner(i % 3 === 2 ? i - 2 : i + 1, b);
      const steps = Math.ceil(Math.abs(b.y - a.y) * 2) || 1;
      for (let step = 0; step <= steps; step++) {
        at.lerpVectors(a, b, step / steps);
        const floor = Math.floor(at.y);
        if (floor < 0 || floor >= FLOORS) continue;
        far[floor] = Math.max(far[floor]!, Math.hypot(at.x - center.x, at.z - center.z));
      }
    }
  });
  const top = far.reduce((last, reach, floor) => (reach ? floor : last), 0);
  return far.map((reach, floor) => {
    if (floor > top + 2) return 0;
    if (floor >= TREETOPS) return Math.max(reach + MARGIN, STRAYS);
    return floor && reach ? reach + MARGIN : 0;
  });
}

/** Loads a model of the tower. The loader itself is only fetched when it is needed. */
export async function loadMesh(url: string, look: Look, clean: boolean): Promise<Model> {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
  MeshoptDecoder.useWorkers?.(2);                          // unpacks beside the page, not in its way
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
  const { min, max } = new Box3().setFromObject(scene);
  const reach = Math.min(max.x - min.x, max.z - min.z) / 2;
  scene.traverse((part) => {
    if (!(part instanceof Mesh)) return;
    const own = part.material as MeshStandardMaterial;
    if (own.map) own.map.colorSpace = SRGBColorSpace;
    part.material = clean ? lit(own, look) : scanned(own.map, look, reach);
  });
  return { scene, reach: clean ? outline(scene, look.center.value) : new Array<number>(FLOORS).fill(reach) };
}
