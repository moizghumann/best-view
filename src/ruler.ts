import type { Vector3 } from 'three';

const element = <T extends Element>(id: string) => document.getElementById(id) as unknown as T;
const metres = (v: number) => `${v.toFixed(v < 10 ? 2 : 1)} m`;

/** A line between two points of the scene, with how far apart they are. */
export class Ruler {
  private readonly root = element<SVGElement>('ruler');
  private readonly line = this.root.querySelector('line')!;
  private readonly ends = [...this.root.querySelectorAll('circle')];
  private readonly label = element<HTMLElement>('length');
  private readonly project: (point: Vector3) => { x: number; y: number } | null;
  private points: Vector3[] = [];

  /** `project` gives where a point is in the window, or null when it is behind the view. */
  constructor(project: (point: Vector3) => { x: number; y: number } | null) {
    this.project = project;
  }

  /** Two points make a line. A third starts a new one. */
  add(point: Vector3) {
    this.points = this.points.length === 2 ? [point] : [...this.points, point];
    const [a, b] = this.points;
    if (a && b) {
      this.label.querySelector('b')!.textContent = metres(a.distanceTo(b));
      this.label.querySelector('span')!.textContent =
        `${metres(Math.abs(a.y - b.y))} up, ${metres(Math.hypot(a.x - b.x, a.z - b.z))} across`;
    }
    this.draw();
  }

  clear() {
    this.points = [];
    this.draw();
  }

  draw() {
    const spots = this.points.map(this.project);
    this.ends.forEach((end, i) => {
      const spot = spots[i];
      end.toggleAttribute('hidden', !spot);
      if (!spot) return;
      end.setAttribute('cx', String(spot.x));
      end.setAttribute('cy', String(spot.y));
    });
    const [a, b] = spots;
    const whole = Boolean(a && b);
    this.line.toggleAttribute('hidden', !whole);
    this.label.hidden = !whole;
    if (!a || !b) return;
    for (const [name, value] of Object.entries({ x1: a.x, y1: a.y, x2: b.x, y2: b.y })) {
      this.line.setAttribute(name, String(value));
    }
    // Beside a steep line, and above a flat one, so it never covers what is measured.
    const flat = Math.abs(a.x - b.x) > Math.abs(a.y - b.y);
    const [x, y] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    this.label.style.translate = flat
      ? `calc(${x}px - 50% - 16px) calc(${Math.min(a.y, b.y)}px - 100% - 12px)` : `${x}px calc(${y}px - 50%)`;
  }
}
