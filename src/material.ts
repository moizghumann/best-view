const GLIDE_MS = 700;
/** Pixels of movement that turn a click into a drag. */
const DRAG = 4;

/**
 * A switch for how the tower is drawn: as points, as the 3D model, or as the photo. Clicking picks
 * one. Dragging the switch across shows everything in between, and letting go picks the nearest.
 */
export class Material {
  private readonly root = document.getElementById('material')!;
  private readonly handle = this.root.querySelector('i')!;
  private readonly buttons: HTMLButtonElement[];
  private readonly onChange: (value: number) => void;
  private now = 0;
  /** The choice to go back to when the photo is taken away. */
  private rest = 0;
  private run = 0;
  /** Where the switch is gliding to, or null while it rests or is held. */
  private goal: number | null = null;

  /** Each choice is a name and the icon that goes with it. */
  constructor(stops: [name: string, icon: string][], onChange: (value: number) => void) {
    this.onChange = onChange;
    this.buttons = stops.map(([name, icon], i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.role = 'radio';
      button.innerHTML = `<svg class="icon"><use href="#icon-${icon}" /></svg><span>${name}</span>`;
      button.addEventListener('click', (event) => { if (!event.detail) this.choose(i); });   // from the keyboard
      return button;
    });
    const { root } = this;
    root.append(...this.buttons);
    root.style.setProperty('--stops', String(stops.length));

    let from: { x: number; value: number } | null = null;
    let dragged = false;
    root.addEventListener('pointerdown', (event) => {
      root.setPointerCapture(event.pointerId);
      from = { x: event.clientX, value: this.now };
      dragged = false;
    });
    root.addEventListener('pointermove', (event) => {
      if (!from) return;
      const moved = event.clientX - from.x;
      if (!dragged && Math.abs(moved) < DRAG) return;
      dragged = true;
      this.run++;
      this.goal = null;
      const track = root.clientWidth * (stops.length - 1) / stops.length;
      this.put(Math.min(Math.max(from.value + moved / track, 0), 1));
      this.onChange(this.now);
    });
    root.addEventListener('pointerup', (event) => {
      if (!from) return;
      from = null;
      const box = root.getBoundingClientRect();
      this.choose(dragged ? Math.round(this.now * (stops.length - 1))
        : Math.min(Math.floor((event.clientX - box.left) / box.width * stops.length), stops.length - 1));
    });
    root.addEventListener('pointercancel', () => {
      if (from && dragged) this.choose(Math.round(this.now * (stops.length - 1)));
      from = null;
    });
    root.addEventListener('keydown', (event) => {
      const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!by) return;
      event.preventDefault();
      event.stopPropagation();
      const next = Math.min(Math.max(Math.round((this.goal ?? this.now) * (stops.length - 1)) + by, 0), stops.length - 1);
      this.choose(next);
      this.buttons[next]!.focus();
    });
    this.put(0);
  }

  get value() { return this.now; }

  /** The choice it rests at, or null while it moves. */
  get resting() {
    const at = this.now * (this.buttons.length - 1);
    return this.goal === null && Number.isInteger(at) ? at : null;
  }

  /** Whether the photo is on its way out. */
  get leaving() { return this.goal !== null && this.goal <= this.last; }

  /** Where the photo starts to fade in. */
  get last() { return (this.buttons.length - 2) / (this.buttons.length - 1); }

  /** Goes to a choice, counted from the left. -1 is the photo. */
  choose(stop: number) {
    const count = this.buttons.length;
    const index = (stop + count) % count;
    if (index < count - 1) this.rest = index;
    this.glide(index / (count - 1));
  }

  /** Takes the photo away again. */
  leave() { this.choose(this.rest); }

  private glide(value: number) {
    if (this.goal === value) return;                       // already on its way
    this.goal = value;
    const from = this.now;
    const run = ++this.run;
    const length = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : GLIDE_MS;
    let start = 0;
    const step = (now: number) => {
      if (this.run !== run) return;
      start ||= now;
      const t = Math.min((now - start) / length, 1);
      this.put(t === 1 ? value : from + (value - from) * (1 - (1 - t) ** 3));
      this.onChange(this.now);
      if (t < 1) requestAnimationFrame(step);
      else this.goal = null;
    };
    requestAnimationFrame(step);
  }

  private put(value: number) {
    this.now = value;
    const last = this.buttons.length - 1;
    this.handle.style.translate = `${value * last * 100}% 0`;
    this.buttons.forEach((button, i) => {
      button.ariaChecked = String(i === Math.round(value * last));
      button.tabIndex = i === Math.round(value * last) ? 0 : -1;
    });
  }
}
