import type { ExploreResult, ExploreRowsResult, ExploreSeriesResult } from '@iracing-engineer/types';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExploreModel } from '@/models/explore-query.model';
import type { ExploreApi } from '@/services/explore.service';
import { CATALOGUE } from '@/testing/explore';
import { countRenders, type RenderCount } from '@/testing/render-count';
import { DEFAULT_QUERY } from '../explore-query.utils';
import { LinesView } from './lines-view';
import { footerNotes } from './result-footer';
import { ResultView } from './result-view';

const base = { cut: {}, carDataLimited: false, unresolved: [], live: false, versions: {}, sessions: ['902:0'], ms: 12 };
const ALICE = { dimension: 'driver' as const, id: 'a', label: 'Alice' };
const BOB = { dimension: 'driver' as const, id: 'b', label: 'Bob' };
const ROWS: ExploreRowsResult = {
  ...base,
  shape: 'rows',
  rows: [
    { groups: [ALICE], value: 92.5, samples: 3 },
    { groups: [BOB], value: null, samples: 0 },
  ],
};
const SERIES: ExploreSeriesResult = {
  ...base,
  shape: 'series',
  series: [
    {
      groups: [ALICE],
      points: [
        { x: 1, y: 90 },
        { x: 2, y: null },
        { x: 3, y: 92 },
      ],
    },
    { groups: [BOB], points: [{ x: 1, y: 91 }] },
  ],
};

describe('ResultView', () => {
  const host = document.createElement('div');
  let model: ExploreModel;

  /** Shows `result` as the answer to `query` in `view`. */
  const show = async (result: ExploreResult, query = DEFAULT_QUERY, view: 'table' | 'bars' | null = null) => {
    model = new ExploreModel({ run: vi.fn().mockResolvedValue(result) } as unknown as ExploreApi);
    model.catalogue.value = CATALOGUE;
    model.chosenView.value = view;
    await model.run(query);
    act(() => render(<ResultView model={model} />, host));
  };

  beforeEach(() => document.body.appendChild(host));
  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  it('shows a value as a stat with its sample count', async () => {
    await show({ ...base, shape: 'value', value: 92.5, samples: 3 });
    expect(host.querySelector('.ht-readout')?.textContent).toBe('1:32.500');
    expect(host.textContent).toContain('3 samples');
  });

  it('gives a value its unit', async () => {
    await show({ ...base, shape: 'value', value: 14, samples: 7 }, { ...DEFAULT_QUERY, field: 'fuel_used', aggregation: 'sum' });
    expect(host.querySelector('.ht-readout')?.textContent).toBe('14L');
  });

  it('shows no data as such, never 0', async () => {
    await show({ ...base, shape: 'value', value: null, samples: 0 });
    expect(host.querySelector('.ht-readout')?.textContent).toBe('No data');
  });

  it('shows rows as a ranked table with a column per group', async () => {
    await show(ROWS, { ...DEFAULT_QUERY, groupBy: ['driver'] });
    const head = [...host.querySelectorAll('th')].map((th) => th.textContent);
    const cells = [...host.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
    expect(head).toEqual(['#', 'driver', 'lap time (s)', 'samples']);
    expect(cells).toEqual([
      ['1', 'Alice', '1:32.500', '3'],
      ['2', 'Bob', '—', '0'],
    ]);
  });

  it('shows rows as bars when chosen, a group without data having no bar', async () => {
    await show(ROWS, { ...DEFAULT_QUERY, groupBy: ['driver'] }, 'bars');
    const rows = [...host.querySelectorAll('[data-testid="bar-row"]')];
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('rect')).not.toBeNull();
    expect(rows[1].querySelector('rect')).toBeNull();
    expect(rows[1].textContent).toContain('No data');
  });

  it('shows a series as one line per group with a legend', async () => {
    await show(SERIES, { ...DEFAULT_QUERY, groupBy: ['driver'], axis: 'lap' });
    expect(host.querySelectorAll('[data-testid="series"] path')).toHaveLength(2);
    expect([...host.querySelectorAll('[aria-label="Legend"] li')].map((li) => li.textContent)).toEqual(['Alice', 'Bob']);
  });

  it('breaks a line at a gap and marks it, never drawing it as 0', async () => {
    await show(SERIES, { ...DEFAULT_QUERY, groupBy: ['driver'], axis: 'lap' });
    const alice = host.querySelector('[data-testid="series"] path')!.getAttribute('d')!;
    // Two separate segments: each starts with a move, and no point sits on the chart's floor.
    expect(alice.match(/M/g)).toHaveLength(2);
    expect(host.querySelectorAll('[data-testid="gap"]')).toHaveLength(1);
  });

  it('shows No data for rows without any', async () => {
    await show({ ...base, shape: 'rows', rows: [] }, { ...DEFAULT_QUERY, groupBy: ['driver'] });
    expect(host.textContent).toContain('No data');
  });

  it('shows No data for a series without a value', async () => {
    await show(
      { ...base, shape: 'series', series: [{ groups: [], points: [{ x: 1, y: null }] }] },
      { ...DEFAULT_QUERY, axis: 'lap' },
    );
    expect(host.querySelector('svg')).toBeNull();
    expect(host.textContent).toContain('No data');
  });

  it('names what was cut in the footer', async () => {
    await show({ ...SERIES, cut: { lines: { shown: 10, total: 14 } }, carDataLimited: true });
    expect(host.querySelector('section p:last-child')?.textContent).toBe(
      'Top 10 of 14 linesCar data shown for your cars only12 ms',
    );
  });
});

describe('footerNotes', () => {
  it('names cut rows', () => {
    expect(footerNotes({ ...ROWS, cut: { rows: { shown: 200, total: 340 } } }, 1000)).toEqual(['200 of 340 rows', '12 ms']);
  });

  it('names lines whose points were cut', () => {
    expect(footerNotes({ ...SERIES, cut: { points: 2 } }, 1000)).toEqual(['Points cut to 1,000 on 2 lines', '12 ms']);
  });

  it('gives only the time when nothing was cut', () => {
    expect(footerNotes(ROWS, 1000)).toEqual(['12 ms']);
  });
});

describe('LinesView hover', () => {
  const host = document.createElement('div');
  let renders: RenderCount;

  beforeEach(() => {
    document.body.appendChild(host);
    renders = countRenders();
  });
  afterEach(() => {
    renders.restore();
    act(() => render(null, host));
    host.remove();
  });

  it("shows each line's nearest value without redrawing the chart", () => {
    act(() => render(<LinesView result={SERIES} field="lap_time" axis="lap" />, host));
    renders.reset();
    const overlay = [...host.querySelectorAll('svg rect')].at(-1)!;
    act(() => {
      overlay.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 10 }));
    });
    expect(host.querySelector('[role="status"]')?.textContent).toBe('lap 1Alice: 1:30.000Bob: 1:31.000');
    expect(renders.of(LinesView)).toBe(0);
  });

  it('hides the tooltip when the pointer leaves', () => {
    act(() => render(<LinesView result={SERIES} field="lap_time" axis="lap" />, host));
    const overlay = [...host.querySelectorAll('svg rect')].at(-1)!;
    act(() => {
      overlay.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    });
    act(() => {
      overlay.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }));
    });
    expect(host.querySelector('[role="status"]')).toBeNull();
  });
});
