import { Color, Quaternion, Vector3 } from 'three';
import type { PosesFile } from '../src/data/poses.ts';
import type { Point, TowerShape } from '../src/scene/towerShape.ts';

const SUN = new Vector3(0.5, 0.75, 0.45).normalize();
const SKY = ['#8fb4cc', '#dbe6ea'];
const GROUND = ['#a9b09a', '#7f8a70'];
const PAD = 11;

/** An SVG of the made-up tower exactly as the photo's camera would see it. */
export function drawPlaceholder(
  photo: PosesFile['photos'][number], shape: TowerShape, center: [number, number], width: number,
): string {
  const height = Math.round(width / photo.aspect);
  const focal = height / 2 / Math.tan((photo.vfov * Math.PI) / 360);
  const camera = new Vector3(...photo.position);
  const toCamera = new Quaternion(...photo.quaternion).invert();
  const world = ([x, y, z]: Point) => new Vector3(x + center[0], y, z + center[1]);
  const project = (p: Vector3) => {
    const v = p.clone().sub(camera).applyQuaternion(toCamera);
    return { x: width / 2 + (v.x / -v.z) * focal, y: height / 2 - (v.y / -v.z) * focal, depth: -v.z };
  };
  const shade = (color: string, normal: Vector3) =>
    `#${new Color(color).multiplyScalar(0.45 + 0.55 * Math.max(0, normal.dot(SUN))).getHexString()}`;
  const outline = (points: Vector3[]) =>
    points.map((p) => { const s = project(p); return `${s.x.toFixed(1)},${s.y.toFixed(1)}`; }).join(' ');

  // Far things first, so near things cover them.
  const parts: { depth: number; svg: string }[] = [];

  for (const { a, b, radius, color } of shape.members) {
    const [from, to] = [world(a), world(b)];
    const [p, q] = [project(from), project(to)];
    const depth = (p.depth + q.depth) / 2;
    const middle = from.clone().add(to).multiplyScalar(0.5);
    const facing = camera.clone().sub(middle).normalize();
    parts.push({
      depth,
      svg: `<line x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${q.x.toFixed(1)}" y2="${q.y.toFixed(1)}"`
        + ` stroke="${shade(color, facing)}" stroke-width="${((2 * radius * focal) / depth).toFixed(2)}" stroke-linecap="round"/>`,
    });
  }

  const turned = (yaw: number) =>
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (-yaw * Math.PI) / 180);

  for (const { center: c, size, yaw, color } of shape.boxes) {
    const middle = world(c);
    const q = turned(yaw);
    const half = new Vector3(...size).multiplyScalar(0.5);
    for (const axis of [0, 1, 2]) {
      for (const sign of [-1, 1]) {
        const local = (u: number, v: number) => {
          const p = new Vector3();
          p.setComponent(axis, sign);
          p.setComponent((axis + 1) % 3, u);
          p.setComponent((axis + 2) % 3, v);
          return p.multiply(half).applyQuaternion(q).add(middle);
        };
        const face = local(0, 0);
        const normal = new Vector3().setComponent(axis, sign).applyQuaternion(q);
        if (normal.dot(camera.clone().sub(face)) <= 0) continue;
        parts.push({
          depth: project(middle).depth,
          svg: `<polygon points="${outline([local(-1, -1), local(1, -1), local(1, 1), local(-1, 1)])}" fill="${shade(color, normal)}"/>`,
        });
      }
    }
  }

  for (const { center: c, radius, yaw, color } of shape.dishes) {
    const middle = world(c);
    const q = turned(yaw);
    const normal = new Vector3(0, 0, -1).applyQuaternion(q);
    const front = normal.dot(camera.clone().sub(middle)) > 0;
    const rim = Array.from({ length: 32 }, (_, i) => {
      const a = (i / 32) * 2 * Math.PI;
      return new Vector3(Math.cos(a) * radius, Math.sin(a) * radius, 0).applyQuaternion(q).add(middle);
    });
    parts.push({
      depth: project(middle).depth,
      svg: `<polygon points="${outline(rim)}" fill="${shade(front ? color : '#a9b1b5', front ? normal : normal.clone().negate())}"/>`,
    });
  }
  parts.sort((a, b) => b.depth - a.depth);

  const forward = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...photo.quaternion)).setY(0);
  const horizon = project(camera.clone().addScaledVector(forward.normalize(), 1e5)).y;
  const pad = [[-PAD, -PAD], [PAD, -PAD], [PAD, PAD], [-PAD, PAD]]
    .map(([x, z]) => world([x!, 0, z!]));
  const padVisible = pad.every((p) => project(p).depth > 0.5);
  const type = Math.round(height * 0.026);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
<defs>
<linearGradient id="sky" x2="0" y2="1"><stop stop-color="${SKY[0]}"/><stop offset="1" stop-color="${SKY[1]}"/></linearGradient>
<linearGradient id="ground" x2="0" y2="1"><stop stop-color="${GROUND[0]}"/><stop offset="1" stop-color="${GROUND[1]}"/></linearGradient>
</defs>
<rect width="${width}" height="${height}" fill="url(#sky)"/>
<rect y="${horizon.toFixed(1)}" width="${width}" height="${Math.max(0, height * 2 - horizon).toFixed(1)}" fill="url(#ground)"/>
${padVisible ? `<polygon points="${outline(pad)}" fill="#c3c1b6"/>` : ''}
${parts.map((p) => p.svg).join('\n')}
<rect x="${type}" y="${height - type * 2.9}" width="${type * 19.5}" height="${type * 1.9}" fill="#16242d" fill-opacity=".82"/>
<text x="${type * 1.7}" y="${height - type * 1.6}" font-family="Helvetica, Arial, sans-serif" font-size="${type}" fill="#fff">Placeholder image ${photo.id}, flight ${photo.flight}</text>
</svg>`;
}
