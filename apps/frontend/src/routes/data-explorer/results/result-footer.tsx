import type { ExploreResult, ExploreUnresolved } from '@iracing-engineer/types';
import { PICK_LABELS } from '../explore-query.utils';

const CAR_DATA_NOTE = 'Car data shown for your cars only';

/** What the result left out, whose car data it shows, and how long it took. */
export function footerNotes(result: ExploreResult, maxPoints: number): string[] {
  const notes: string[] = [];
  const { lines, rows, points } = result.cut;
  if (lines) notes.push(`Top ${lines.shown} of ${lines.total} lines`);
  if (rows)
    notes.push(`${rows.shown.toLocaleString('en')} of ${rows.total.toLocaleString('en')} rows`);
  if (points) {
    notes.push(
      `Points cut to ${maxPoints.toLocaleString('en')} on ${points} ${points === 1 ? 'line' : 'lines'}`,
    );
  }
  if (result.carDataLimited) notes.push(CAR_DATA_NOTE);
  for (const note of unresolvedNotes(result.unresolved)) notes.push(note);
  notes.push(`${result.ms} ms`);
  return notes;
}

/** A relative pick that matched no car, said once whichever sessions it missed in. */
export function unresolvedNotes(unresolved: readonly ExploreUnresolved[]): string[] {
  const notes = unresolved.map(({ pick, reason }) => {
    const name = PICK_LABELS[pick];
    if (reason === 'no_car') return `${name}: you have no car in this session`;
    if (pick === 'ahead') return "No car ahead: you're leading";
    if (pick === 'behind') return "No car behind: you're last";
    return `No ${name.toLowerCase()} yet`;
  });
  return [...new Set(notes)];
}

export function ResultFooter({ result, maxPoints }: { result: ExploreResult; maxPoints: number }) {
  return (
    <p class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
      {footerNotes(result, maxPoints).map((note) =>
        note === CAR_DATA_NOTE ? (
          <a
            key={note}
            href="/data-explorer/reference#concept-car-data"
            class="underline hover:text-text"
          >
            {note}
          </a>
        ) : (
          <span key={note}>{note}</span>
        ),
      )}
    </p>
  );
}
