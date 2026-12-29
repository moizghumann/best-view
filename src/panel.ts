import type { Photo } from './data/poses.ts';
import type { Measure } from './match/picker.ts';
import { calm } from './spring.ts';

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface Seen {
  photo: Photo;
  /** What it shows, in words. */
  place: string;
  /** Null when the view faces away from the tower. */
  measure: Measure | null;
  /** Metres from the drone to what is in the middle of the view. */
  away: number | null;
  /** The person opened this photo, so it stays whatever the view does. */
  held: boolean;
  others: Other[];
  title: string;
}

/** Another photo to open, with a few words on how it differs. */
export interface Other { photo: Photo; side: string; turn: string }

/** How long the view rests before the other photos sharpen. */
const REST_MS = 400;

/** The photo on the right. The old photo stays up until the new one is ready to draw. */
export class Panel {
  private readonly frame = element('frame');
  private readonly about = element('about');
  private readonly message = element('message');
  private readonly spot = element('spot');
  private readonly images = [...this.frame.querySelectorAll('img')] as [HTMLImageElement, HTMLImageElement];
  private front = 0;
  private seen: Seen | null = null;
  private drawn: Photo | null = null;
  /** The small photos made so far, kept so that they never load twice. */
  private readonly small = new Map<Photo, HTMLLIElement>();
  private sharpening = 0;
  /** A photo on its way to the frame. */
  private landing: HTMLElement | null = null;

  onFly: (photo: Photo) => void = () => {};
  /** Takes the photo off the 3D view. */
  onBack: () => void = () => {};
  onOpen: (photo: Photo) => void = () => {};
  onRelease: () => void = () => {};
  /** The photo was clicked, to see it larger. */
  onCloser: (photo: Photo, place: string) => void = () => {};
  /** The photo on screen has changed. */
  onDraw: (photo: Photo | null) => void = () => {};

  constructor() {
    element('fly').addEventListener('click', () => { if (this.drawn) this.onFly(this.drawn); });
    element('back').addEventListener('click', () => this.onBack());
    element('closer').addEventListener('click', () => {
      if (this.drawn && this.seen) this.onCloser(this.drawn, this.seen.place);
    });
    element('release').addEventListener('click', () => this.onRelease());
  }

  /** The photo on screen now, which may still be the one before the one asked for. */
  get photo() { return this.drawn; }

  /** Shows a sentence in place of a photo, and photos to open instead. */
  say(text: string, instead: Other[] = []) {
    this.seen = this.drawn = null;
    this.images.forEach((image) => image.classList.remove('shown'));
    this.frame.removeAttribute('aria-busy');
    this.point(null);
    this.about.hidden = element('closer').hidden = true;
    this.message.textContent = text;
    this.message.hidden = false;
    this.offer('Closest photos of this spot', instead);
    this.onDraw(null);
  }

  async show(seen: Seen) {
    const { photo } = seen;
    const asked = this.seen?.photo;
    this.seen = seen;
    if (this.drawn === photo) {                            // also when it is back before the next one loaded
      this.frame.removeAttribute('aria-busy');
      this.describe(seen);
      return;
    }
    if (asked === photo) return;

    this.frame.setAttribute('aria-busy', 'true');
    const loader = new Image();
    loader.src = photo.full;
    const loaded = await loader.decode().then(() => true, () => false);
    if (this.seen?.photo !== photo) return;                // the view moved on meanwhile
    if (!loaded) {
      this.say(`${photo.id} could not be loaded from ${photo.full}`);
      return;
    }

    const next = this.images[1 - this.front]!;
    next.src = photo.full;
    await next.decode().catch(() => undefined);
    if (this.seen?.photo !== photo) return;
    this.images[this.front]!.classList.remove('shown');
    next.classList.add('shown');
    this.front = 1 - this.front;
    this.drawn = photo;
    this.message.hidden = true;
    this.frame.removeAttribute('aria-busy');
    this.describe(this.seen);
    this.onDraw(photo);
  }

  /** Puts the ring on a spot in the photo: -1 to 1, right and up. */
  point(at: { x: number; y: number } | null) {
    this.spot.hidden = !at;
    if (!at) return;
    this.spot.style.left = `${((at.x + 1) / 2) * 100}%`;
    this.spot.style.top = `${((1 - at.y) / 2) * 100}%`;
  }

  /** How the photo on screen compares with the view, also while the view moves. */
  compare(measure: Seen['measure'], away: number | null) {
    element('angle').textContent = `${Math.round(measure?.angle ?? 180)}°`;
    element('away').textContent = away === null ? '' : `${Math.round(away)} m`;
    element('away').parentElement!.hidden = away === null;
    this.point(measure?.inPhoto ?? null);
  }

  private describe({ photo, place, measure, away, held, others, title }: Seen) {
    this.images[this.front]!.alt = `Drone photo ${photo.id}: ${place}`;
    this.images[1 - this.front]!.alt = '';
    this.frame.style.aspectRatio = String(photo.aspect);
    this.about.hidden = element('closer').hidden = false;
    element('place').textContent = place;
    element('name').textContent = photo.id;
    element('flight').textContent = String(photo.flight);
    this.compare(measure, away);
    element('release').hidden = !held;
    this.offer(title, others);
  }

  private offer(title: string, photos: Other[]) {
    const section = element('others');
    section.hidden = !photos.length;
    section.querySelector('h3')!.textContent = title;
    section.querySelector('ul')!.replaceChildren(...photos.map(({ photo, side, turn }) => {
      const item = this.small.get(photo) ?? this.make(photo);
      item.querySelector('b')!.textContent = side;
      item.querySelector('span')!.textContent = turn;
      return item;
    }));
    // Once the view rests, the large photos take the place of the small ones, which look soft at this size.
    clearTimeout(this.sharpening);
    this.sharpening = window.setTimeout(() => photos.forEach(({ photo }) => void this.sharpen(photo)), REST_MS);
  }

  private async sharpen(photo: Photo) {
    const image = this.small.get(photo)?.querySelector('img');
    if (!image || image.dataset.sharp) return;
    image.dataset.sharp = 'yes';
    const large = new Image();
    large.src = photo.mid;
    if (await large.decode().then(() => true, () => false)) image.src = photo.mid;
    else delete image.dataset.sharp;
  }

  /** Takes a small photo across to the frame, where the large one then takes its place. */
  private carry(image: HTMLImageElement) {
    if (calm()) return;
    const [from, to] = [image.getBoundingClientRect(), this.frame.getBoundingClientRect()];
    const flying = image.cloneNode() as HTMLImageElement;
    flying.className = 'flying';
    Object.assign(flying.style, { left: `${to.x}px`, top: `${to.y}px`, width: `${to.width}px`, height: `${to.height}px` });
    document.body.append(flying);
    // Moved and cut to shape without laying the page out again: scaled evenly, and clipped to the tile.
    const scale = Math.max(from.width / to.width, from.height / to.height);
    const [cutX, cutY] = [(to.width - from.width / scale) / 2, (to.height - from.height / scale) / 2];
    const [x, y] = [from.x + from.width / 2 - to.x - to.width / 2, from.y + from.height / 2 - to.y - to.height / 2];
    flying.animate([
      { transform: `translate(${x}px, ${y}px) scale(${scale})`, clipPath: `inset(${cutY}px ${cutX}px round ${4 / scale}px)` },
      { transform: 'none', clipPath: 'inset(0 round 4px)' },
    ], { duration: 520, easing: 'cubic-bezier(0.22, 1, 0.3, 1)', fill: 'both' });
    this.landing?.remove();
    this.landing = flying;
    setTimeout(() => {
      flying.animate({ opacity: [1, 0] }, { duration: 240, fill: 'forwards' }).finished.then(() => flying.remove(), () => {});
    }, 560);
  }

  private make(photo: Photo): HTMLLIElement {
    const image = new Image();
    image.src = photo.thumb;
    image.alt = '';
    const button = document.createElement('button');
    button.type = 'button';
    button.append(image, document.createElement('b'), ' ', document.createElement('span'));
    button.addEventListener('click', () => {
      this.carry(image);
      this.onOpen(photo);
    });
    const item = document.createElement('li');
    item.append(button);
    this.small.set(photo, item);
    return item;
  }
}
