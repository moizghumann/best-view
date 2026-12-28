import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group,
  InstancedMesh, MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D,
  Quaternion, Vector3,
} from 'three';
import { towerShape, type TowerShape } from './towerShape.ts';

const UP = new Vector3(0, 1, 0);
const outward = (yaw: number) => new Quaternion().setFromAxisAngle(UP, -MathUtils.degToRad(yaw));

/**
 * A closed skin around the lattice. It is never drawn. Aiming at it rather than at the thin
 * struts keeps the target steady when the view passes over the gaps between them.
 */
function skin(outline: TowerShape['outline']): Mesh {
  const vertices: number[] = [];
  const index: number[] = [];
  outline.forEach(({ y, halfWidth: w }, ring) => {
    vertices.push(-w, y, -w, w, y, -w, w, y, w, -w, y, w);
    if (ring === 0) return;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const [a, b, c, d] = [ring * 4 - 4 + i, ring * 4 - 4 + j, ring * 4 + i, ring * 4 + j];
      index.push(a, b, c, b, d, c);
    }
  });
  const top = (outline.length - 1) * 4;
  index.push(top, top + 1, top + 2, top, top + 2, top + 3);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setIndex(index);
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
  mesh.visible = false;
  return mesh;
}

export interface TowerModel {
  group: Group;
  /** What the view can aim at. */
  solids: Object3D[];
}

export function buildTower(center: Vector3, height: number): TowerModel {
  const shape = towerShape(height);
  const group = new Group();
  group.position.copy(center);

  const members = new InstancedMesh(
    new CylinderGeometry(1, 1, 1, 8),
    new MeshStandardMaterial({ roughness: 0.65 }), shape.members.length);
  const matrix = new Matrix4();
  shape.members.forEach(({ a, b, radius, color }, i) => {
    const [from, to] = [new Vector3(...a), new Vector3(...b)];
    const along = to.clone().sub(from);
    matrix.compose(
      from.clone().add(to).multiplyScalar(0.5),
      new Quaternion().setFromUnitVectors(UP, along.clone().normalize()),
      new Vector3(radius, along.length(), radius));
    members.setMatrixAt(i, matrix);
    members.setColorAt(i, new Color(color));
  });

  const boxes = new InstancedMesh(
    new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ roughness: 0.5 }), shape.boxes.length);
  shape.boxes.forEach(({ center: c, size, yaw, color }, i) => {
    matrix.compose(new Vector3(...c), outward(yaw), new Vector3(...size));
    boxes.setMatrixAt(i, matrix);
    boxes.setColorAt(i, new Color(color));
  });

  const dishes = shape.dishes.map(({ center: c, radius, yaw, color }) => {
    const dish = new Mesh(
      new CylinderGeometry(radius, radius * 0.75, 0.3, 32).rotateX(-Math.PI / 2),
      new MeshStandardMaterial({ color, roughness: 0.4 }));
    dish.position.set(...c);
    dish.quaternion.copy(outward(yaw));
    return dish;
  });

  const hull = skin(shape.outline);
  group.add(members, boxes, ...dishes, hull);
  group.traverse((o) => { o.castShadow = o !== hull; });
  group.updateMatrixWorld(true);
  return { group, solids: [hull, boxes, ...dishes] };
}
