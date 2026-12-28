import type { Photo } from './data/poses.ts';

const PHOTOS_PER_SECOND = 4;
const HEIGHT = 44;
const GAP = 10;
const SVG = 'http://www.w3.org/2000/svg';

interface Events {
  /** `at` counts photos and may fall between two of them. */
  onSeek(at: number, playing: boolean): void;
  onStop(): void;
}

/** Every flight as a line of how high the drone was, one step per photo. Plays and scrubs them. */
export class Timeline {
  private readonly root = document.getElementById('timeline')!;
  private readonly plot = document.getElementById('profile') as unknown as SVGSVGElement;
  private readonly button = document.getElementById('play') as HTMLButtonElement;
  private readonly head = document.createElementNS(SVG, 'circle');
  private readonly photos: Photo[];
  private readonly events: Events;
  /** Where each photo falls across the plot, before it is stretched to the width there is. */
  private readonly steps: number[] = [];
  private readonly span: number;
  private readonly heights: [low: number, high: number];
  private at = 0;
  private playing = false;
  private last = 0;

  constructor(photos: Photo[], events: Events) {
    this.photos = photos;
    this.events = events;
    let x = 0;
    photos.forEach((photo, i) => {
      if (i && photo.flight !== photos[i - 1]!.flight) x += GAP;
      this.steps.push(x++);
    });
    this.span = Math.max(x - 1, 1);
    const heights = photos.map((p) => p.position.y);
    this.heights = [Math.min(...heights), Math.max(...heights)];
    this.head.setAttribute('r', '4');

    this.button.addEventListener('click', () => this.toggle());
    this.plot.addEventListener('pointerdown', (event) => {
      this.plot.setPointerCapture(event.pointerId);
      this.scrub(event);
    });
    this.plot.addEventListener('pointermove', (event) => { if (event.buttons) this.scrub(event); });
    this.plot.addEventListener('pointerup', () => { if (!this.playing) this.events.onStop(); });
    new ResizeObserver(() => this.draw()).observe(this.plot);
  }

  setVisible(visible: boolean) {
    this.root.hidden = !visible;
    if (!visible) this.stop();
  }

  toggle() {
    if (this.playing) { this.stop(); return; }
    this.playing = true;
    if (this.at >= this.photos.length - 1) this.at = 0;
    this.last = performance.now();
    this.label();
    requestAnimationFrame((now) => this.play(now));
  }

  stop() {
    if (!this.playing) return;
    this.playing = false;
    this.label();
    this.events.onStop();
  }

  /** Moves the dot to a photo that was opened some other way. */
  show(photo: Photo) {
    if (this.playing) return;
    this.at = this.photos.indexOf(photo);
    this.place();
  }

  private play(now: number) {
    if (!this.playing) return;
    this.at += Math.min(now - this.last, 1000) / 1000 * PHOTOS_PER_SECOND;
    this.last = now;
    if (this.at >= this.photos.length - 1) {
      this.at = this.photos.length - 1;
      this.place();
      this.stop();
      return;
    }
    this.place();
    this.events.onSeek(this.at, true);
    requestAnimationFrame((next) => this.play(next));
  }

  private scrub(event: PointerEvent) {
    const box = this.plot.getBoundingClientRect();
    const wanted = (event.clientX - box.left) / box.width * this.span;
    let nearest = 0;
    this.steps.forEach((step, i) => {
      if (Math.abs(step - wanted) < Math.abs(this.steps[nearest]! - wanted)) nearest = i;
    });
    this.at = nearest;
    this.place();
    this.events.onSeek(nearest, this.playing);
  }

  private label() {
    this.button.setAttribute('aria-label', this.playing ? 'Pause' : 'Play the flights');
    this.button.classList.toggle('playing', this.playing);
  }

  private spot(at: number): [number, number] {
    const [i, j] = [Math.floor(at), Math.min(Math.ceil(at), this.photos.length - 1)];
    const t = this.photos[i]!.flight === this.photos[j]!.flight ? at - i : 0;
    const mix = (a: number, b: number) => a + (b - a) * t;
    const [low, high] = this.heights;
    const y = mix(this.photos[i]!.position.y, this.photos[j]!.position.y);
    return [
      mix(this.steps[i]!, this.steps[j]!) / this.span * this.plot.clientWidth,
      HEIGHT - 6 - (y - low) / Math.max(high - low, 1) * (HEIGHT - 12)];
  }

  private place() {
    const [x, y] = this.spot(this.at);
    this.head.setAttribute('cx', String(x));
    this.head.setAttribute('cy', String(y));
  }

  private draw() {
    if (!this.plot.clientWidth) return;
    const flights = new Map<number, number[]>();
    this.photos.forEach(({ flight }, i) => flights.set(flight, [...flights.get(flight) ?? [], i]));
    const parts: SVGElement[] = [];
    const names = document.getElementById('flight-names')!;
    names.replaceChildren();
    for (const [flight, members] of flights) {
      const line = document.createElementNS(SVG, 'polyline');
      line.setAttribute('points', members.map((i) => this.spot(i).join(',')).join(' '));
      parts.push(line);
      const name = document.createElement('span');
      name.textContent = `Flight ${flight}`;
      name.style.left = `${this.spot(members[0]!)[0]}px`;
      names.append(name);
    }
    this.plot.replaceChildren(...parts, this.head);
    this.place();
  }
}
