import type { ExploreResult } from '@iracing-engineer/types';

/** What the result left out, whose car data it shows, and how long it took. */
export function footerNotes(result: ExploreResult, maxPoints: number): string[] {
  const notes: string[] = [];
  const { lines, rows, points } = result.cut;
  if (lines) notes.push(`Top ${lines.shown} of ${lines.total} lines`);
  if (rows) notes.push(`${rows.shown.toLocaleString('en')} of ${rows.total.toLocaleString('en')} rows`);
  if (points) {
    notes.push(`Points cut to ${maxPoints.toLocaleString('en')} on ${points} ${points === 1 ? 'line' : 'lines'}`);
  }
  if (result.carDataLimited) notes.push('Car data shown for your cars only');
  notes.push(`${result.ms} ms`);
  return notes;
}

export function ResultFooter({ result, maxPoints }: { result: ExploreResult; maxPoints: number }) {
  return (
    <p class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
      {footerNotes(result, maxPoints).map((note) => (
        <span key={note}>{note}</span>
      ))}
    </p>
  );
}
