const GLYPHS = '#$%&/<>*+=0123456789';
const STEP_MS = 34;

/** Swaps the letters of a label through other signs, left to right, until it reads `text`. */
export function scramble(label: HTMLElement, text: string) {
  if (label.dataset.goal === text) return;
  label.dataset.goal = text;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { label.textContent = text; return; }
  let step = 0;
  const turn = () => {
    if (label.dataset.goal !== text) return;               // a newer text has taken over
    const settled = Math.floor(step++ / 1.5);
    label.textContent = [...text].map((letter, i) => i < settled || letter === ' '
      ? letter : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]).join('');
    if (settled < text.length) setTimeout(turn, STEP_MS);
    else delete label.dataset.goal;
  };
  turn();
}
