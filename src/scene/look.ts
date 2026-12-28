import { Matrix4, PerspectiveCamera, Vector2, Vector3, type IUniform } from 'three';
import type { Photo } from '../data/poses.ts';

/**
 * How everything reconstructed is coloured. The photo in the panel acts as a lamp: what it shows
 * keeps its real colours, and the rest is left in grey. Points and the 3D model share this.
 */
export interface Look extends Record<string, IUniform> {
  /** World to photo, for the photo being left and the one being switched to. */
  lampFrom: IUniform<Matrix4>;
  lampTo: IUniform<Matrix4>;
  /** 0 is all `lampFrom`, 1 is all `lampTo`. */
  lampMix: IUniform<number>;
  /** How far the rest is turned to grey. 0 shows every real colour. */
  lampStrength: IUniform<number>;
  center: IUniform<Vector3>;
  towerHeight: IUniform<number>;
  /** Metres from the tower at which the land starts to darken, and at which it is gone. */
  fade: IUniform<Vector2>;
  /** Seconds since the scene began to appear. */
  reveal: IUniform<number>;
  /** The height up to which the 3D model has replaced the points, and how far out it reaches. */
  modelFront: IUniform<number>;
  modelReach: IUniform<number>;
}

/** Below every point, so nothing has been replaced. */
export const NO_MODEL = -100;

/** A lamp that lights nothing. */
export const NO_LAMP = new Matrix4().set(0, 0, 0, 9, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 1);

/** A lamp that lights everything: every point falls in the middle of its photo. */
export const DAYLIGHT = new Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1);

export function makeLook(center: Vector3, height: number): Look {
  return {
    lampFrom: { value: NO_LAMP.clone() },
    lampTo: { value: NO_LAMP.clone() },
    lampMix: { value: 1 },
    lampStrength: { value: 1 },
    center: { value: center },
    towerHeight: { value: height },
    fade: { value: new Vector2(130, 245) },
    reveal: { value: 0 },
    modelFront: { value: NO_MODEL },
    modelReach: { value: 30 },
  };
}

/** The matrix that takes a point in the world to where it falls in the photo. */
export function lampOf(photo: Photo): Matrix4 {
  const camera = new PerspectiveCamera(photo.vfov * 180 / Math.PI, photo.aspect, 0.5, 1000);
  camera.position.copy(photo.position);
  camera.quaternion.copy(photo.quaternion);
  camera.updateMatrixWorld();
  return camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
}

export const LOOK_GLSL = /* glsl */`
  uniform mat4 lampFrom;
  uniform mat4 lampTo;
  uniform float lampMix;
  uniform float lampStrength;
  uniform vec3 center;
  uniform float towerHeight;
  uniform vec2 fade;
  uniform float reveal;
  uniform float modelFront;
  uniform float modelReach;

  bool replaced(vec3 world) {
    return world.y < modelFront && distance(world.xz, center.xz) < modelReach;
  }
  /** A thin bright edge where the model is taking over from the points. */
  float edge(vec3 world) {
    return distance(world.xz, center.xz) < modelReach ? exp(-abs(world.y - modelFront) * 3.0) * 1.5 : 0.0;
  }

  float underLamp(mat4 lamp, vec3 world) {
    vec4 at = lamp * vec4(world, 1.0);
    if (at.w <= 0.0) return 0.0;
    vec2 edge = abs(at.xy / at.w);
    return 1.0 - smoothstep(0.95, 1.03, max(edge.x, edge.y));
  }

  vec3 toLinear(vec3 c) { return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); }

  /** Real colour under the lamp, cool grey elsewhere, darker around the tower, black far away. */
  vec3 lookAt(vec3 color, vec3 world, float ofTower) {
    float lit = mix(underLamp(lampFrom, world), underLamp(lampTo, world), lampMix);
    float light = dot(color, vec3(0.2126, 0.7152, 0.0722));
    vec3 rich = mix(vec3(light), color, 1.12) * 1.25;
    vec3 grey = vec3(0.93, 0.98, 1.05) * light * mix(0.44, 0.75, ofTower);
    float away = distance(world.xz, center.xz);
    vec3 shown = mix(rich, mix(grey, rich, lit), lampStrength);
    return max(shown, 0.0) * (1.0 - smoothstep(fade.x, fade.y, away));
  }
`;
