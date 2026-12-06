import { describe, it } from 'mocha';
import { expect } from 'chai';
import { h } from 'preact';
import { render } from 'preact-render-to-string';
import type { ExplorerSlice } from '@iracing-engineer/types';
import { Chart } from '../../../src/pages/explorer/Chart.js';
import { emptyLines, entitiesOf } from '../../../src/pages/explorer/model.js';
import { emptySlice } from '../../../src/explorer/slice.js';

const slice = (over: Partial<ExplorerSlice> = {}): ExplorerSlice => ({
  ...emptySlice('empty', { axis: 'session', point: 'gap_ahead' }, 'k'),
  state: 'ok',
  cars: [{ carIdx: 0, carNumber: '7', teamName: null, carClassId: null, carClassName: null }],
  selectedCars: [0],
  lines: [
    {
      id: 'car0',
      carIdx: 0,
      driverId: null,
      stintNo: null,
      points: [
        { x: 1, y: 2 },
        { x: 2, y: 3 },
        { x: 3, y: null },
        { x: 4, y: 5 },
        { x: 5, y: 6 },
      ],
    },
  ],
  ...over,
});

const render_ = (s: ExplorerSlice) => render(h(Chart, { slice: s, showFlagged: false }));

describe('Chart', () => {
  it('breaks the line at a null: two segments, no zero drawn', () => {
    const html = render_(slice());
    const d = [...html.matchAll(/<path d="([^"]+)"[^>]*stroke-width="2"/g)].map((m) => m[1]);
    expect(d).to.have.length(1);
    expect(d[0].match(/M/g)).to.have.length(2);
  });

  it('marks the stretch with no data with the hatch strip', () => {
    expect(render_(slice())).to.include('url(#nodata)');
  });

  it('draws a lap with no time as nothing, with a marker only where there is a value', () => {
    const s = slice({
      point: 'lap_time',
      lines: [
        {
          id: 'car0',
          carIdx: 0,
          driverId: null,
          stintNo: null,
          points: [
            { x: 1, y: 91, lap: 1, flags: [] },
            { x: 2, y: null, lap: 2, flags: [] },
            { x: 3, y: 93, lap: 3, flags: [] },
          ],
        },
      ],
    });
    const markers = render_(s).match(/<circle/g) ?? [];
    expect(markers).to.have.length(2);
  });

  it('hides in, out and invalid laps unless asked, and hollows them out when shown', () => {
    const s = slice({
      point: 'lap_time',
      lines: [
        {
          id: 'car0',
          carIdx: 0,
          driverId: null,
          stintNo: null,
          points: [
            { x: 1, y: 91, lap: 1, flags: [] },
            { x: 2, y: 150, lap: 2, flags: ['in_lap'] },
          ],
        },
      ],
    });
    expect(render(h(Chart, { slice: s, showFlagged: false })).match(/<circle/g)).to.have.length(1);
    const shown = render(h(Chart, { slice: s, showFlagged: true }));
    expect(shown.match(/<circle/g)).to.have.length(2);
    expect(shown).to.include('fill="var(--surface)"');
  });

  it('draws a metric reference line only when it has a value', () => {
    const base = slice();
    const withValue = render_({
      ...base,
      metricLines: [{ carIdx: 0, driverId: null, value: 4, samples: 12, partial: false }],
    });
    expect(withValue).to.include('n=12');
    const none = render_({
      ...base,
      metricLines: [{ carIdx: 0, driverId: null, value: null, samples: 0, partial: false }],
    });
    expect(none).not.to.include('n=0');
  });
});

describe('explorer model', () => {
  it('colours by order of first appearance and never cycles past eight', () => {
    const lines = Array.from({ length: 10 }, (_, i) => ({
      id: `c${i}`,
      carIdx: i,
      driverId: null,
      stintNo: null,
      points: [],
    }));
    const slots = [...entitiesOf(slice({ lines })).values()].map((e) => e.slot);
    expect(slots.slice(0, 8)).to.deep.equal([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(slots.slice(8)).to.deep.equal([null, null]);
  });

  it('lists lines that have no value at all', () => {
    const s = slice({
      lines: [{ id: 'x', carIdx: 0, driverId: null, stintNo: null, points: [{ x: 1, y: null }] }],
    });
    expect(emptyLines(s, false)).to.have.length(1);
  });
});
