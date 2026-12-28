import { BufferAttribute, BufferGeometry, Color, Group, Points, PointsMaterial } from 'three';
import { readPly, type Points as Cloud } from '../data/ply.ts';
import type { TowerModel } from './tower.ts';

/** How wide each point is drawn, in metres. */
const TOWER_POINT = 0.07;
const SURROUNDINGS_POINT = 0.25;

function linear(rgb: Uint8Array): Uint16Array {
  const color = new Color();
  const table = Uint16Array.from({ length: 256 }, (_, v) =>
    Math.round(color.setRGB(v / 255, 0, 0, 'srgb').r * 65535));
  return Uint16Array.from(rgb, (v) => table[v]!);
}

function draw({ xyz, rgb }: Cloud, size: number): Points {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(xyz, 3));
  geometry.setAttribute('color', new BufferAttribute(linear(rgb), 3, true));
  return new Points(geometry, new PointsMaterial({ size, vertexColors: true }));
}

async function load(url: string): Promise<Cloud> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The point cloud could not be loaded from ${url}.`);
  return readPly(new Uint8Array(await response.arrayBuffer()));
}

/** The reconstructed tower and what stands around it, as coloured points. */
export async function loadCloud(towerUrl: string, surroundingsUrl: string): Promise<TowerModel> {
  const [near, far] = await Promise.all([load(towerUrl), load(surroundingsUrl)]);
  const tower = draw(near, TOWER_POINT);
  const group = new Group();
  group.add(tower, draw(far, SURROUNDINGS_POINT));
  return { group, solids: [tower] };
}
