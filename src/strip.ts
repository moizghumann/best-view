import type { Photo } from './data/poses.ts';
import { calm, spring } from './spring.ts';

const PHOTOS_PER_SECOND = 4;
/** Pixels between two flights, and above the bars. */
const GAP = 24;
const ABOVE = 8;
/** How tall the best bar is, in pixels. */
const TALL = 36;
/** The height of a bar whose photo does not show what is being looked at, in pixels. */
const STUB = 3;
/** Bars rise and fall on springs. */
const PACE = 19;
const DAMPING = 0.58;
/** Bars near the pointer rise to meet it: by how much, and how far to each side, in pixels. */
const LIFT = 0.42;
const AROUND = 15;

interface Events {
  /** `at` counts photos and may fall between two of them. */
  onSeek(at: number, playing: boolean): void;
  onStop(): void;
  /** The pointer is over a photo's bar, `x` pixels across the window, or has left. */
  onPeek(photo: Photo | null, x: number): void;
}

/**
 * Every photo as a bar, in the order they were taken. A bar is as tall as its photo is good for
 * the view of the moment, so the row moves as the view does. It also plays and scrubs the flights.
 */
export class Strip {
  private readonly canvas = document.getElementById('strip') as HTMLCanvasElement;
  private readonly button = document.getElementById('play') as HTMLButtonElement;
  private readonly names = document.getElementById('flight-names')!;
  private readonly photos: Photo[];
  private readonly events: Events;
  /** Where the middle of each bar is, in pixels from the left, and how far apart two of them are. */
  private places: number[] = [];
  private pitch = 4;
  private readonly heights: Float32Array;
  private readonly speeds: Float32Array;
  /** How far across the pointer is, or null when it is elsewhere. */
  private pointer: number | null = null;
  private goals: ArrayLike<number>;
  private at = 0;
  private peeked = -1;
  private playing = false;
  private playedAt = 0;
  private drawnAt = 0;
  private awake = false;

  constructor(photos: Photo[], events: Events) {
    this.photos = photos;
    this.events = events;
    this.heights = new Float32Array(photos.length);
    this.speeds = new Float32Array(photos.length);
    this.goals = this.heights;

    const { canvas } = this;
    this.button.addEventListener('click', () => this.toggle());
    canvas.addEventListener('pointerdown', (event) => {
      canvas.setPointerCapture(event.pointerId);
      this.peek(-1, 0);
      this.seek(this.under(event));
    });
    canvas.addEventListener('pointermove', (event) => {
      this.pointer = event.offsetX;
      this.wake();
      if (event.buttons) this.seek(this.under(event));
      else this.peek(this.under(event), event.clientX);
    });
    canvas.addEventListener('pointerleave', () => {
      this.pointer = null;
      this.peek(-1, 0);
    });
    canvas.addEventListener('pointerup', () => { if (!this.playing) this.events.onStop(); });
    canvas.addEventListener('pointercancel', () => { if (!this.playing) this.events.onStop(); });
    canvas.setAttribute('aria-valuemin', '1');
    canvas.setAttribute('aria-valuemax', String(photos.length));
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  /** How good each photo is for the view now, from 0 to 1. */
  rate(goals: ArrayLike<number>) {
    this.goals = goals;
    this.wake();
  }

  toggle() {
    if (this.playing) { this.stop(); return; }
    this.playing = true;
    if (this.at >= this.photos.length - 1) this.at = 0;
    this.playedAt = performance.now();
    this.label();
    requestAnimationFrame((now) => this.play(now));
  }

  stop() {
    if (!this.playing) return;
    this.playing = false;
    this.label();
    this.events.onStop();
  }

  /** Marks the photo on screen. */
  show(photo: Photo) {
    if (this.playing) return;
    this.at = this.photos.indexOf(photo);
    this.canvas.setAttribute('aria-valuenow', String(this.at + 1));
    this.canvas.setAttribute('aria-valuetext', `${photo.id}, flight ${photo.flight}`);
    this.wake();
  }

  private play(now: number) {
    if (!this.playing) return;
    this.at += Math.min(now - this.playedAt, 1000) / 1000 * PHOTOS_PER_SECOND;
    this.playedAt = now;
    const end = this.at >= this.photos.length - 1;
    if (end) this.at = this.photos.length - 1;
    this.wake();
    if (end) { this.stop(); return; }
    this.events.onSeek(this.at, true);
    requestAnimationFrame((next) => this.play(next));
  }

  private seek(i: number) {
    this.at = i;
    this.wake();
    this.events.onSeek(i, this.playing);
  }

  private peek(i: number, x: number) {
    if (i === this.peeked && i < 0) return;
    this.peeked = i;
    this.wake();
    this.events.onPeek(this.photos[i] ?? null, x);
  }

  /** The bar nearest the pointer. */
  private under(event: PointerEvent): number {
    const box = this.canvas.getBoundingClientRect();
    const wanted = event.clientX - box.left;
    let nearest = 0;
    this.places.forEach((place, i) => {
      if (Math.abs(place - wanted) < Math.abs(this.places[nearest]! - wanted)) nearest = i;
    });
    return nearest;
  }

  private label() {
    this.button.setAttribute('aria-label', this.playing ? 'Pause' : 'Play the flights');
    this.button.classList.toggle('playing', this.playing);
  }

  private resize() {
    const { canvas, names } = this;
    const { clientWidth, clientHeight } = canvas;
    if (!clientWidth) return;
    canvas.width = Math.round(clientWidth * devicePixelRatio);
    canvas.height = Math.round(clientHeight * devicePixelRatio);
    // Each flight is as wide as its number of photos asks for.
    const starts = this.photos.flatMap((photo, i) =>
      (i && photo.flight === this.photos[i - 1]!.flight ? [] : [i]));
    const gap = Math.min(GAP, clientWidth / 24);
    this.pitch = (clientWidth - (starts.length - 1) * gap) / this.photos.length;
    this.places = [];
    names.replaceChildren(...starts.map((start, nth) => {
      const end = starts[nth + 1] ?? this.photos.length;
      const left = start * this.pitch + nth * gap;
      for (let i = start; i < end; i++) this.places.push(left + (i - start + 0.5) * this.pitch);
      const name = document.createElement('span');
      name.textContent = `Flight ${this.photos[start]!.flight}`;
      name.style.left = `${left}px`;
      name.style.width = `${(end - start) * this.pitch}px`;
      return name;
    }));
    this.wake();
  }

  private wake() {
    if (this.awake) return;
    this.awake = true;
    this.drawnAt = performance.now();
    requestAnimationFrame((now) => this.draw(now));
  }

  /** Draws, and keeps drawing until every bar has reached its height. */
  private draw(now: number) {
    const { canvas, heights, goals } = this;
    const { speeds, pointer } = this;
    const still = calm();
    const passed = Math.max(now - this.drawnAt, 1);
    this.drawnAt = now;
    let furthest = 0;
    for (let i = 0; i < heights.length; i++) {
      const lift = pointer === null ? 0 : LIFT * Math.exp(-(((this.places[i]! - pointer) / AROUND) ** 2));
      const goal = Math.min(goals[i]! + lift * (1 - goals[i]! * 0.6), 1.1);
      const { at, speed } = still ? { at: goal, speed: 0 }
        : spring({ at: heights[i]!, speed: speeds[i]! }, goal, passed, PACE, DAMPING);
      heights[i] = at;
      speeds[i] = speed;
      furthest = Math.max(furthest, Math.abs(goal - at), Math.abs(speed) * 0.05);
    }

    const context = canvas.getContext('2d')!;
    const { width, height } = canvas;
    const ratio = devicePixelRatio;
    const thick = Math.max(Math.round(this.pitch * ratio * 0.45), 1);
    const floor = (ABOVE + TALL) * ratio;
    context.clearRect(0, 0, width, height);
    const bar = (place: number, tall: number, light: number, wide = thick) => {
      context.fillStyle = `rgb(255 255 255 / ${light})`;
      context.fillRect(Math.round(place * ratio - wide / 2), floor - tall, wide, tall);
    };
    heights.forEach((height, i) => {
      const good = Math.max(height, 0);
      const tall = Math.round((STUB + good * (TALL * 0.86 - STUB)) * ratio);
      bar(this.places[i]!, tall, i === this.peeked ? 1 : 0.3 + good * 0.5);
    });
    const [i, j] = [Math.floor(this.at), Math.min(Math.ceil(this.at), this.photos.length - 1)];
    // The flight on screen has its name lit.
    const flight = `Flight ${this.photos[Math.round(this.at)]!.flight}`;
    for (const name of this.names.children) name.classList.toggle('now', name.textContent === flight);
    const place = this.places[i]! + (this.places[j]! - this.places[i]!) * (this.at - i);
    context.clearRect(Math.round((place - 3.5) * ratio), 0, 7 * ratio, height);
    bar(place, TALL * ratio, 1, Math.round(2 * ratio));

    if (furthest > 0.003) requestAnimationFrame((next) => this.draw(next));
    else this.awake = false;
  }
}
