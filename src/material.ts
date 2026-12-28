import type { Photo } from './data/poses.ts';

const FACET = 11;
const SNAP = 0.05;
const GLIDE_MS = 900;
const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};
/** The same number between 0 and 1 for the same `n` every time. */
const chance = (n: number) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };

/**
 * One slider for how the tower is drawn: as points, as the 3D model, as the photo, or anything in
 * between. Its track is a strip of the photo on screen, drawn in those same three ways.
 */
export class Material {
  private readonly root = document.getElementById('material')!;
  private readonly canvas = this.root.querySelector('canvas')!;
  private readonly handle = this.root.querySelector('i')!;
  private readonly buttons: HTMLButtonElement[];
  private readonly stops: string[];
  private readonly onChange: (value: number) => void;
  private image: HTMLImageElement | null = null;
  private wanted = '';
  private now = 0;
  /** Where the handle last stood still short of the photo. */
  private rest = 0;
  private held = false;
  private runs = 0;
  private gliding = 0;

  constructor(stops: string[], onChange: (value: number) => void) {
    this.stops = stops;
    this.onChange = onChange;
    this.buttons = stops.map((name, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      button.addEventListener('click', () => this.glide(this.place(i)));
      return button;
    });
    document.getElementById('stops')!.replaceChildren(...this.buttons);

    const { root } = this;
    const under = (event: PointerEvent) => {
      const box = root.getBoundingClientRect();
      const value = Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1);
      return stops.map((_, i) => this.place(i)).find((stop) => Math.abs(stop - value) < SNAP) ?? value;
    };
    root.addEventListener('pointerdown', (event) => {
      root.setPointerCapture(event.pointerId);
      this.held = true;
      this.glide(under(event));
    });
    root.addEventListener('pointermove', (event) => {
      if (root.hasPointerCapture(event.pointerId) && (event.movementX || event.movementY)) this.set(under(event));
    });
    const drop = () => {
      this.held = false;
      if (!this.gliding) this.settle();
    };
    root.addEventListener('pointerup', drop);
    root.addEventListener('pointercancel', drop);
    root.addEventListener('keydown', (event) => {
      const by = { ArrowLeft: -0.1, ArrowDown: -0.1, ArrowRight: 0.1, ArrowUp: 0.1 }[event.key];
      if (!by) return;
      event.preventDefault();
      event.stopPropagation();
      this.set(Math.min(Math.max(this.now + by, 0), 1));
      this.settle();
    });
    new ResizeObserver(() => this.draw()).observe(this.canvas);
    this.put(0);
  }

  get value() { return this.now; }

  /** Where a stop lies along the track. */
  place(stop: number) { return stop / (this.stops.length - 1); }

  /** The last stop before the photo. The photo fades in from there on. */
  get last() { return this.place(this.stops.length - 2); }

  /** Takes the photo away again. */
  leave() { this.glide(this.rest); }

  private settle() { if (this.now <= this.last) this.rest = this.now; }

  /** Moves the handle at once. */
  set(value: number) {
    this.gliding = 0;
    this.put(value);
    this.onChange(value);
  }

  /** Moves the handle there smoothly, taking the scene along. */
  glide(value: number) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { this.set(value); this.settle(); return; }
    const from = this.now;
    const run = ++this.runs;
    this.gliding = run;
    let start = 0;
    const step = (now: number) => {
      if (this.gliding !== run) return;
      start ||= now;
      const t = Math.min((now - start) / GLIDE_MS, 1);
      this.put(t === 1 ? value : from + (value - from) * (1 - (1 - t) ** 3));
      this.onChange(this.now);
      if (t < 1) { requestAnimationFrame(step); return; }
      this.gliding = 0;
      if (!this.held) this.settle();
    };
    requestAnimationFrame(step);
  }

  /** Draws the track from this photo. */
  async show(photo: Photo) {
    if (this.wanted === photo.full) return;
    this.wanted = photo.full;
    const image = new Image();
    image.src = photo.full;
    if (!await image.decode().then(() => true, () => false) || this.wanted !== photo.full) return;
    this.image = image;
    this.draw();
  }

  private put(value: number) {
    this.now = value;
    const { root, handle, buttons, stops } = this;
    handle.style.left = `${value * 100}%`;
    const near = Math.round(value * (stops.length - 1));
    buttons.forEach((button, i) => button.classList.toggle('here', i === near));
    root.setAttribute('aria-valuenow', String(Math.round(value * 100)));
    root.setAttribute('aria-valuetext', stops[near]!);
  }

  private draw() {
    const { canvas, image } = this;
    const { clientWidth, clientHeight } = canvas;
    if (!clientWidth) return;
    const ratio = devicePixelRatio;
    const [width, height] = [Math.round(clientWidth * ratio), Math.round(clientHeight * ratio)];
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.fillStyle = '#0b0b0b';
    context.fillRect(0, 0, width, height);
    if (!image) return;

    // The middle of the photo, as wide as the track.
    const tall = image.naturalWidth * height / width;
    context.drawImage(image, 0, (image.naturalHeight - tall) / 2, image.naturalWidth, tall, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    const color = (x: number, y: number) => {
      const at = (Math.min(Math.max(Math.round(y), 0), height - 1) * width
        + Math.min(Math.max(Math.round(x), 0), width - 1)) * 4;
      return `${data[at]} ${data[at + 1]} ${data[at + 2]}`;
    };
    // The photo fades out to the left, over the model, which fades out over the points.
    context.globalCompositeOperation = 'destination-in';
    const fade = context.createLinearGradient(0, 0, width, 0);
    const hasModel = this.stops.length > 2;
    fade.addColorStop(hasModel ? 0.66 : 0.4, 'transparent');
    fade.addColorStop(hasModel ? 0.84 : 0.75, '#000');
    context.fillStyle = fade;
    context.fillRect(0, 0, width, height);
    context.globalCompositeOperation = 'destination-over';

    if (hasModel) {
      const side = FACET * ratio;
      const corner = (column: number, row: number): [number, number] => [
        (column + (chance(column * 31 + row * 7) - 0.5) * 0.8) * side,
        (row + (chance(column * 17 + row * 53) - 0.5) * 0.8) * side];
      for (let row = -1; row <= height / side + 1; row++) {
        for (let column = 0; column <= width / side + 1; column++) {
          const solid = smooth(0.24, 0.42, (column + chance(column * 5 + row * 3) * 4 - 2) * side / width);
          if (solid < 0.5) continue;
          const [a, b, c, d] = [corner(column, row), corner(column + 1, row), corner(column, row + 1), corner(column + 1, row + 1)];
          for (const facet of [[a, b, c], [b, d, c]]) {
            const [x, y] = [0, 1].map((axis) => facet.reduce((sum, p) => sum + p[axis]!, 0) / 3) as [number, number];
            context.fillStyle = context.strokeStyle = `rgb(${color(x, y)})`;
            context.beginPath();
            facet.forEach(([px, py], i) => (i ? context.lineTo(px, py) : context.moveTo(px, py)));
            context.closePath();
            context.fill();
            context.stroke();
          }
        }
      }
    }
    const pointsEnd = hasModel ? 0.45 : 0.7;
    const count = width * pointsEnd * height / (ratio * ratio) / 9;
    for (let i = 0; i < count; i++) {
      const [x, y] = [chance(i + 0.5) * width * pointsEnd, chance(i * 3.7 + 9) * height];
      context.fillStyle = `rgb(${color(x, y)})`;
      context.beginPath();
      context.arc(x, y, (0.7 + chance(i * 1.3) * 0.5) * ratio, 0, 7);
      context.fill();
    }
    context.fillStyle = '#0b0b0b';
    context.fillRect(0, 0, width, height);
    context.globalCompositeOperation = 'source-over';
  }
}
