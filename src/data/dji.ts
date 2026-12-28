import { Euler, MathUtils, Quaternion } from 'three';

/**
 * Gimbal angles, in degrees, as a Three.js camera rotation.
 * Yaw is clockwise from north and pitch is up from level. North is -z, east is +x.
 */
export function djiQuaternion(yaw: number, pitch: number, roll: number): Quaternion {
  const { degToRad } = MathUtils;
  return new Quaternion().setFromEuler(
    new Euler(degToRad(pitch), -degToRad(yaw), -degToRad(roll), 'YXZ'));
}

/** Vertical field of view, in degrees, from the 35 mm equivalent focal length. */
export function verticalFov(focal35: number, width: number, height: number): number {
  const focalPixels = (focal35 / 43.27) * Math.hypot(width, height);
  return MathUtils.radToDeg(2 * Math.atan(height / 2 / focalPixels));
}
