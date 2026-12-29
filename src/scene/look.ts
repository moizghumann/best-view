import { Matrix4, PerspectiveCamera, Vector2, Vector3, type IUniform } from 'three';
import type { Photo } from '../data/poses.ts';
import { BAND } from './sweep.ts';

/** What the points and the 3D model need to know to take their places. */
export interface Look extends Record<string, IUniform> {
  center: IUniform<Vector3>;
  towerHeight: IUniform<number>;
  /** Seconds since the scene began to appear. */
  reveal: IUniform<number>;
  /** The height up to which a 3D model has replaced the points, and up to which that is the scanned one. */
  modelFront: IUniform<number>;
  scanFront: IUniform<number>;
  /** How far out from the centre line each replaces them, for each metre of height. */
  cleanReach: IUniform<number[]>;
  scanReach: IUniform<number[]>;
}

/**
 * How everything reconstructed is coloured. The photo in the panel acts as a lamp: what it shows
 * keeps its real colours, and the rest is left in grey.
 */
export interface Light extends Record<string, IUniform> {
  /** World to photo, for the photo being left and the one being switched to. */
  lampFrom: IUniform<Matrix4>;
  lampTo: IUniform<Matrix4>;
  /** 0 is all `lampFrom`, 1 is all `lampTo`. */
  lampMix: IUniform<number>;
  /** How far the rest is turned to grey. 0 shows every real colour. */
  lampStrength: IUniform<number>;
  /** Metres from the tower at which the land starts to darken, and at which it is gone. */
  fade: IUniform<Vector2>;
}

/** Metres of height that `cleanReach` and `scanReach` cover. */
export const FLOORS = 72;

/** A lamp that lights nothing. */
export const NO_LAMP = new Matrix4().set(0, 0, 0, 9, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 1);

/** A lamp that lights everything: every point falls in the middle of its photo. */
export const DAYLIGHT = new Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1);

export const makeLook = (center: Vector3, height: number): Look => ({
  center: { value: center },
  towerHeight: { value: height },
  reveal: { value: 0 },
  modelFront: { value: -BAND * 4 },
  scanFront: { value: -BAND * 4 },
  cleanReach: { value: new Array<number>(FLOORS).fill(0) },
  scanReach: { value: new Array<number>(FLOORS).fill(0) },
});

export const makeLight = (fade: [number, number]): Light => ({
  lampFrom: { value: NO_LAMP.clone() },
  lampTo: { value: NO_LAMP.clone() },
  lampMix: { value: 1 },
  lampStrength: { value: 1 },
  fade: { value: new Vector2(...fade) },
});

/** The matrix that takes a point in the world to where it falls in the photo. */
export function lampOf(photo: Photo): Matrix4 {
  const camera = new PerspectiveCamera(photo.vfov * 180 / Math.PI, photo.aspect, 0.5, 1000);
  camera.position.copy(photo.position);
  camera.quaternion.copy(photo.quaternion);
  camera.updateMatrixWorld();
  return camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
}

/** For the shaders that place things. */
export const LOOK_GLSL = /* glsl */`
  uniform vec3 center;
  uniform float towerHeight;
  uniform float reveal;
  uniform float modelFront;
  uniform float scanFront;
  uniform float cleanReach[${FLOORS}];
  uniform float scanReach[${FLOORS}];

  /* Whether a model stands here instead. Around the edge, chance thins the points out bit by bit. */
  bool replaced(vec3 world, float chance) {
    float height = world.y + (chance - 0.5) * ${BAND.toFixed(1)};
    if (height > modelFront) return false;
    int storey = int(clamp(world.y, 0.0, ${FLOORS - 1}.0));
    return distance(world.xz, center.xz) < (height < scanFront ? scanReach[storey] : cleanReach[storey]);
  }
`;

/** For the shader that lights the picture, pixel by pixel. */
export const LIGHT_GLSL = /* glsl */`
  uniform mat4 lampFrom;
  uniform mat4 lampTo;
  uniform float lampMix;
  uniform float lampStrength;
  uniform vec2 fade;

  vec3 toLinear(vec3 c) { return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); }

  float underLamp(mat4 lamp, vec3 world) {
    vec4 at = lamp * vec4(world, 1.0);
    if (at.w <= 0.0) return 0.0;
    vec2 edge = abs(at.xy / at.w);
    return 1.0 - smoothstep(0.95, 1.03, max(edge.x, edge.y));
  }

  /* Real colour under the lamp, cool grey elsewhere, darker around the tower, black far away. */
  vec3 lookAt(vec3 color, vec3 world, float ofTower, float away) {
    float lit = mix(underLamp(lampFrom, world), underLamp(lampTo, world), lampMix);
    float light = dot(color, vec3(0.2126, 0.7152, 0.0722));
    vec3 rich = mix(vec3(light), color, 1.12) * 1.25;
    vec3 grey = vec3(0.93, 0.98, 1.05) * light * mix(0.44, 0.75, ofTower);
    vec3 shown = mix(rich, mix(grey, rich, lit), lampStrength);
    return max(shown, 0.0) * (1.0 - smoothstep(fade.x, fade.y, away));
  }
`;
