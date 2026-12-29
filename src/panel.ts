import type { Photo } from './data/poses.ts';
import type { Measure } from './match/picker.ts';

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

/** Loads a picture. Gives false when that fails. */
function ready(file: string): Promise<boolean> {
  const image = new Image();
  image.fetchPriority = 'high';
  image.src = file;
  return image.decode().then(() => true, () => false);
}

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

  onFly: (photo: Photo) => void = () => {};
  /** Takes the photo off the 3D view. */
  onBack: () => void = () => {};
  onOpen: (photo: Photo) => void = () => {};
  onRelease: () => void = () => {};
  /** The photo was clicked, to see it larger. */
  onCloser: (photo: Photo, place: string) => void = () => {};
  /** The photo on screen has changed. */
  onDraw: (photo: Photo | null) => void = () => {};
  /** There is something to show for the first time. */
  onFirst: () => void = () => {};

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
    this.onFirst();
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
    const sharp = ready(photo.full);
    // The very first photo has nothing before it to stay up, so a smaller copy stands in for it.
    if (!asked && !this.drawn && await Promise.race([sharp.then(() => false), ready(photo.mid)])) {
      if (this.seen?.photo === photo) await this.put(photo, photo.mid);
    }
    const loaded = await sharp;
    if (this.seen?.photo !== photo) return;                // the view moved on meanwhile
    if (this.drawn === photo) {
      if (loaded) this.images[this.front]!.src = photo.full;
      return;
    }
    if (!loaded) {
      this.say(`${photo.id} could not be loaded from ${photo.full}`);
      return;
    }

    await this.put(photo, photo.full);
  }

  /** Fades a photo in over the one before it. */
  private async put(photo: Photo, file: string) {
    const next = this.images[1 - this.front]!;
    next.src = file;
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
    this.onFirst();
  }

  /** Puts the ring on a spot in the photo: -1 to 1, right and up. */
  point(at: { x: number; y: number } | null) {
    this.spot.hidden = !at;
    if (!at) return;
    const across = `${((at.x + 1) / 2) * 100}%`;
    this.spot.style.left = across;
    this.frame.style.setProperty('--at', across);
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
    const items = photos.map(({ photo, side, turn }) => {
      const item = this.small.get(photo) ?? this.make(photo);
      item.querySelector('b')!.textContent = side;
      item.querySelector('span')!.textContent = turn;
      return item;
    });
    // Putting the same ones back would cut short how they come in.
    const list = section.querySelector('ul')!;
    if (items.length !== list.children.length || items.some((item, i) => item !== list.children[i])) list.replaceChildren(...items);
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

  private make(photo: Photo): HTMLLIElement {
    const image = new Image();
    image.src = photo.thumb;
    image.alt = '';
    const button = document.createElement('button');
    button.type = 'button';
    button.append(image, document.createElement('b'), ' ', document.createElement('span'));
    button.addEventListener('click', () => this.onOpen(photo));
    const item = document.createElement('li');
    item.append(button);
    this.small.set(photo, item);
    return item;
  }
}
