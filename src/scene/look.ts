import { Matrix4, PerspectiveCamera, Vector2, Vector3, type IUniform, type Texture } from 'three';
import type { Photo } from '../data/poses.ts';

/** What the points and the 3D model need to know to take their places. */
export interface Look extends Record<string, IUniform> {
  center: IUniform<Vector3>;
  towerHeight: IUniform<number>;
  /** Seconds since the scene began to appear. */
  reveal: IUniform<number>;
  /** The height up to which the 3D model has replaced the points, and how far out it reaches. */
  modelFront: IUniform<number>;
  modelReach: IUniform<number>;
  /** How much the points near that height are stirred up: 0 at rest, 1 while it moves fast. */
  stir: IUniform<number>;
}

/**
 * How everything reconstructed is coloured. The photo in the panel acts as a lamp: what it shows
 * has its real colours, down to the detail of the photo itself, and the rest is left in grey.
 */
export interface Light extends Record<string, IUniform> {
  /** World to photo, for the photo being left and the one being switched to. */
  lampFrom: IUniform<Matrix4>;
  lampTo: IUniform<Matrix4>;
  /** The photos themselves, how much each is there, and how far each sees in each direction. */
  photoFrom: IUniform<Texture | null>;
  photoTo: IUniform<Texture | null>;
  thereFrom: IUniform<number>;
  thereTo: IUniform<number>;
  sightFrom: IUniform<Texture | null>;
  sightTo: IUniform<Texture | null>;
  /** 0 is all `lampFrom`, 1 is all `lampTo`. */
  lampMix: IUniform<number>;
  /** The light of the new photo spreads from here, and has come this far. Below 0 the two just blend. */
  wave: IUniform<Vector3>;
  waveReach: IUniform<number>;
  /** How far the rest is turned to grey. 0 shows every real colour. */
  lampStrength: IUniform<number>;
  /** Metres from the tower at which the land starts to darken, and at which it is gone. */
  fade: IUniform<Vector2>;
}

/** Below every point, so nothing has been replaced. */
export const NO_MODEL = -100;

/** A lamp that lights nothing. */
export const NO_LAMP = new Matrix4().set(0, 0, 0, 9, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 1);

/** A lamp that lights everything: every point falls in the middle of its photo. */
export const DAYLIGHT = new Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1);

export const makeLook = (center: Vector3, height: number): Look => ({
  center: { value: center },
  towerHeight: { value: height },
  reveal: { value: 0 },
  modelFront: { value: NO_MODEL },
  modelReach: { value: 30 },
  stir: { value: 0 },
});

export const makeLight = (fade: [number, number]): Light => ({
  lampFrom: { value: NO_LAMP.clone() },
  lampTo: { value: NO_LAMP.clone() },
  photoFrom: { value: null },
  photoTo: { value: null },
  thereFrom: { value: 0 },
  thereTo: { value: 0 },
  sightFrom: { value: null },
  sightTo: { value: null },
  lampMix: { value: 1 },
  wave: { value: new Vector3() },
  waveReach: { value: -1 },
  lampStrength: { value: 1 },
  fade: { value: new Vector2(...fade) },
});

/** Where the nearest and farthest things a lamp can light are, in metres. */
export const LAMP_NEAR = 1;
export const LAMP_FAR = 700;

/** A camera that sees what the photo shows. */
export function cameraOf(photo: Photo): PerspectiveCamera {
  const camera = new PerspectiveCamera(photo.vfov * 180 / Math.PI, photo.aspect, LAMP_NEAR, LAMP_FAR);
  camera.position.copy(photo.position);
  camera.quaternion.copy(photo.quaternion);
  camera.updateMatrixWorld();
  return camera;
}

/** The matrix that takes a point in the world to where it falls in the photo. */
export function lampOf(photo: Photo): Matrix4 {
  const camera = cameraOf(photo);
  return camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
}

/** For the shaders that place things. */
export const LOOK_GLSL = /* glsl */`
  uniform vec3 center;
  uniform float towerHeight;
  uniform float reveal;
  uniform float modelFront;
  uniform float modelReach;
  uniform float stir;

  bool replaced(vec3 world) {
    return world.y < modelFront && distance(world.xz, center.xz) < modelReach;
  }
  /* The picture holds plain colours. Its alpha tells tower from land, and how much something glows. */
  float tag(float ofTower, float glow) { return ofTower * 0.5 + min(glow, 1.0) * 0.49; }
`;

/** For the shader that lights the picture, pixel by pixel. */
export const LIGHT_GLSL = /* glsl */`
  uniform mat4 lampFrom;
  uniform mat4 lampTo;
  uniform sampler2D photoFrom;
  uniform sampler2D photoTo;
  uniform float thereFrom;
  uniform float thereTo;
  uniform highp sampler2D sightFrom;
  uniform highp sampler2D sightTo;
  uniform float lampMix;
  uniform vec3 wave;
  uniform float waveReach;
  uniform float lampStrength;
  uniform vec2 fade;
  uniform float turn;

  vec3 toLinear(vec3 c) { return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); }

  float metres(float d) {
    const float n = ${LAMP_NEAR.toFixed(1)};
    const float f = ${LAMP_FAR.toFixed(1)};
    return n * f / (f - d * (f - n));
  }

  /* The colour a lamp gives something, and in alpha whether it reaches there at all. */
  vec4 underLamp(mat4 lamp, sampler2D photo, highp sampler2D sight, float there, vec3 world, vec3 own, float ofTower) {
    vec4 at = lamp * vec4(world, 1.0);
    if (at.w <= 0.0) return vec4(own, 0.0);
    vec2 p = at.xy / at.w;
    vec2 edge = abs(p);
    float lit = 1.0 - smoothstep(0.97, 1.01, max(edge.x, edge.y));
    if (there <= 0.0 || lit <= 0.0) return vec4(own, lit);
    vec2 uv = p * 0.5 + 0.5;
    // Something nearer to the drone may stand in the way. Then the photo shows that instead.
    vec2 texel = 1.0 / vec2(textureSize(sight, 0));
    float slack = 0.35 + at.w * 0.012;
    // One look a frame, from another corner each time, softens the edge of the shadow.
    vec2 corner = vec2(mod(turn, 2.0), mod(floor(turn * 0.5), 2.0)) - 0.5;
    float open = step(at.w - slack, metres(texture2D(sight, uv + texel * corner).x));
    vec3 shot = texture2D(photo, uv).rgb;
    // Around the edges of thin steel the photo shows what is behind it. There the point knows better.
    float apart = length(sqrt(shot) - sqrt(own));
    float trust = mix(smoothstep(0.55, 0.28, apart), smoothstep(0.3, 0.1, apart), ofTower) * open * there;
    return vec4(mix(own, shot, trust), lit);
  }

  /* Real colour under the lamp, cool grey elsewhere, darker around the tower, black far away. */
  vec3 lookAt(vec3 own, vec3 world, float ofTower, float away) {
    float mixed = lampMix;
    float rim = 0.0;
    if (waveReach >= 0.0 && lampMix < 1.0) {
      float ahead = waveReach - distance(world, wave);
      float soft_ = 1.5 + waveReach * 0.12;
      mixed = smoothstep(0.0, 1.0, ahead / soft_);
      rim = exp(-pow(ahead / soft_ * 2.2 - 0.6, 2.0)) * (1.0 - lampMix);
    }
    vec4 a = mixed < 1.0 ? underLamp(lampFrom, photoFrom, sightFrom, thereFrom, world, own, ofTower) : vec4(own, 0.0);
    vec4 b = mixed > 0.0 ? underLamp(lampTo, photoTo, sightTo, thereTo, world, own, ofTower) : vec4(own, 0.0);
    float lit = mix(a.a, b.a, mixed);
    float share = lit > 0.0 ? b.a * mixed / lit : 0.0;
    vec3 color = mix(a.rgb, b.rgb, share);
    float light = dot(color, vec3(0.2126, 0.7152, 0.0722));
    vec3 rich = mix(vec3(light), color, 1.12) * 1.25;
    float dull = dot(own, vec3(0.2126, 0.7152, 0.0722));
    vec3 grey = vec3(0.93, 0.98, 1.05) * dull * mix(0.44, 0.75, ofTower);
    vec3 shown = mix(rich, mix(grey, rich, lit), lampStrength);
    shown += shown * rim * 1.6 + vec3(0.5, 0.75, 1.0) * rim * (0.02 + dull * 0.25);
    return max(shown, 0.0) * (1.0 - smoothstep(fade.x, fade.y, away));
  }
`;
