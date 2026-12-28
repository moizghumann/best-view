import { Box3, DoubleSide, Group, Mesh, ShaderMaterial, SRGBColorSpace, type MeshStandardMaterial, type Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { LOOK_GLSL, type Look } from './look.ts';

/** The photos already hold the light and shadow, so the model is drawn with none of its own. */
const material = (map: Texture | null, look: Look) => new ShaderMaterial({
  side: DoubleSide,
  uniforms: { ...look, map: { value: map }, plain: { value: map ? 0 : 1 } },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    varying vec3 vWorld;
    void main() {
      vUv = uv;
      vec4 world = modelMatrix * vec4(position, 1.0);
      vWorld = world.xyz;
      gl_Position = projectionMatrix * viewMatrix * world;
    }`,
  fragmentShader: /* glsl */`
    ${LOOK_GLSL}
    uniform sampler2D map;
    uniform float plain;
    varying vec2 vUv;
    varying vec3 vWorld;
    void main() {
      if (!replaced(vWorld)) discard;
      vec3 color = mix(texture2D(map, vUv).rgb, vec3(0.35), plain);
      float onTower = 1.0 - smoothstep(6.0, 9.0, distance(vWorld.xz, center.xz));
      gl_FragColor = vec4(lookAt(color, vWorld, onTower * smoothstep(1.5, 3.0, vWorld.y)) + edge(vWorld), 1.0);
    }`,
});

/** The reconstructed tower as a textured model. */
export async function loadMesh(url: string, look: Look): Promise<Group> {
  const { scene } = await new GLTFLoader().loadAsync(url);
  scene.traverse((part) => {
    if (!(part instanceof Mesh)) return;
    const { map } = part.material as MeshStandardMaterial;
    if (map) map.colorSpace = SRGBColorSpace;
    part.material = material(map, look);
    part.frustumCulled = false;
  });
  const { min, max } = new Box3().setFromObject(scene);
  look.modelReach.value = Math.min(max.x - min.x, max.z - min.z) / 2;
  return scene;
}
