/** Member chip colours, in the order they are handed out (Docs/Specs/schedule-core.md §1). */
export const SCHEDULE_COLOURS: readonly string[] = [
  '#60a5fa',
  '#fb923c',
  '#86efac',
  '#e879f9',
  '#fde047',
  '#22d3ee',
  '#f87171',
  '#a78bfa',
  '#2dd4bf',
  '#f472b6',
  '#bef264',
  '#94a3b8',
];

/** The first colour no member has; with all taken, the least used, first in palette order on a tie. */
export function pickColour(taken: readonly string[]): string {
  let best = SCHEDULE_COLOURS[0];
  let bestCount = Infinity;
  for (const colour of SCHEDULE_COLOURS) {
    const count = taken.filter((t) => t === colour).length;
    if (count < bestCount) {
      best = colour;
      bestCount = count;
    }
  }
  return best;
}
