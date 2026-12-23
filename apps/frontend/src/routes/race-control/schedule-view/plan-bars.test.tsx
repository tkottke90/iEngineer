import '@tkottke90/theme-hexagon-tactical';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clock } from '@/routes/schedule/schedule.utils';
import { detail } from '@/testing/schedules';
import { PlanBars } from './plan-bars';
import type { Bars, Block as SlotBar, ForecastBar, RepairBar } from './schedule-view.utils';

const T0 = Date.parse('2027-01-23T12:00:00.000Z');
const at = (min: number) => T0 + min * 60_000;

/** A slot on the forecast row, driven by Tom (user 1) unless said otherwise. */
const slot = (slotNo: number, from: number, to: number, over: Partial<SlotBar> = {}): SlotBar => ({
  kind: 'slot',
  slotNo,
  from: at(from),
  to: at(to),
  driverId: 1,
  open: false,
  conflict: false,
  state: 'ahead',
  ...over,
});

/** An incident on the forecast row, as `barsOf` hands it over. */
const repair = (from: number, to: number): RepairBar => ({
  kind: 'repair',
  from: at(from),
  to: at(to),
  what: 'Tow and repair',
  until: 'ended',
});

const bars = (forecast: ForecastBar[], nowMs = at(400)): Bars => ({
  startMs: at(0),
  endMs: at(360),
  ticks: [],
  plan: [],
  forecast,
  nowMs,
});

describe('PlanBars blocks', () => {
  let host: HTMLDivElement;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  const draw = (forecast: ForecastBar[], nowMs?: number) =>
    act(() => render(<PlanBars d={detail()} bars={bars(forecast, nowMs)} />, host));
  const block = (n: number) => host.querySelector(`[data-row="forecast"][data-slot="${n}"]`);

  it('labels a block only once it is wide enough for the label', () => {
    // 6 h across about 916 units: 120 min is ~305 units, 5 min ~13.
    draw([slot(1, 0, 120), slot(2, 120, 125)]);
    expect(block(1)?.querySelector('text')?.textContent).toBe('TO');
    expect(block(2)?.querySelector('text')).toBe(null);
  });

  it("sets a driven block's label on its plain colour, over the stripes", () => {
    draw([slot(1, 0, 120, { state: 'done' })]);
    const rects = [...(block(1)?.querySelectorAll('rect') ?? [])];
    // The shape, the stripes over it, then the label's backing in the driver's colour.
    expect(rects.map((r) => r.getAttribute('fill'))).toEqual([
      '#60a5fa',
      expect.stringMatching(/^url\(#done-hatch-/),
      '#60a5fa',
    ]);
  });

  /** A block's drawn left and right edges, from its main rect. */
  const edges = (el: Element | null | undefined) => {
    const r = el?.querySelector('rect');
    const x = Number(r?.getAttribute('x'));
    return [x, x + Number(r?.getAttribute('width'))] as const;
  };
  // The chart maps 6 h onto 916 units, from x = 76: a minute is 916 / 360 units.
  const unitsPerMin = 916 / 360;

  describe('an incident in the forecast row (Docs/Specs/schedule-incident-panel.md §8)', () => {
    const cut = [
      slot(1, 0, 100),
      slot(2, 100, 140, { cutEnd: true }),
      repair(140, 170),
      slot(2, 170, 240, { cutStart: true }),
      slot(3, 240, 360),
    ];

    it('draws the repair block as wide as the time it covers, with no inset and no label', () => {
      draw(cut);
      const inc = host.querySelector('[data-incident]');
      const [from, to] = edges(inc);
      expect(to - from).toBeCloseTo(30 * unitsPerMin, 1);
      expect(from).toBeCloseTo(76 + 140 * unitsPerMin, 1);
      expect(inc?.querySelector('text')).toBe(null);
      expect(inc?.querySelector('rect[fill^="url(#incident-hatch-"]')).not.toBe(null);
    });

    it('sets the cut edges of a slot flush against the repair, and leaves its real edges inset', () => {
      draw(cut);
      const [before, after] = [...host.querySelectorAll('[data-row="forecast"][data-slot="2"]')];
      const inc = edges(host.querySelector('[data-incident]'));
      // Cut edge: exactly the repair's edge. Real edge: one unit in from the slot's own start or end.
      expect(edges(before)[1]).toBeCloseTo(inc[0], 1);
      expect(edges(after)[0]).toBeCloseTo(inc[1], 1);
      expect(edges(before)[0]).toBeCloseTo(76 + 100 * unitsPerMin + 1, 1);
      expect(edges(after)[1]).toBeCloseTo(76 + 240 * unitsPerMin - 1, 1);
    });

    it('leaves no two blocks of the row overlapping', () => {
      draw(cut);
      const row = [...host.querySelectorAll('[data-row="forecast"]')]
        .map(edges)
        .sort((a, b) => a[0] - b[0]);
      row.slice(1).forEach((e, i) => expect(e[0]).toBeGreaterThanOrEqual(row[i]![1] - 0.001));
    });
  });

  describe('the time cursor', () => {
    const label = () => host.querySelector('[data-now-label]');
    const cursor = () => host.querySelector('[data-now]');

    it('reads Now and the time, with the colon in a span of its own that blinks', () => {
      draw([slot(1, 0, 360)], at(150));
      const time = clock(new Date(at(150)).toISOString());
      expect(label()?.textContent).toBe(`Now ${time}`);
      const colon = label()?.querySelector('[data-colon]');
      expect(colon?.textContent).toBe(':');
      // The hours and minutes stay still around it.
      expect(label()?.textContent?.replace(colon!.textContent!, '')).toBe(
        `Now ${time.replace(':', '')}`,
      );
      expect(colon?.getAttribute('class')).toContain('animate-blink');
      expect(colon?.getAttribute('class')).toContain('motion-reduce:animate-none');
    });

    /** The flag's outline: its x extent, from the polygon's points. */
    const flag = () => {
      const xs = (label()?.querySelector('polygon')?.getAttribute('points') ?? '')
        .trim()
        .split(/\s+/)
        .map((p) => Number(p.split(',')[0]));
      return { left: Math.min(...xs), right: Math.max(...xs) };
    };

    it('stands at the time on the axis, the flag hanging from it and trailing behind', () => {
      draw([slot(1, 0, 360)], at(180));
      const x = Number(cursor()?.getAttribute('x1'));
      // Half way along 6 h, from x = 76 to 992.
      expect(x).toBeCloseTo((76 + 992) / 2, 1);
      expect(label()?.getAttribute('data-side')).toBe('behind');
      // Its edge is on the line, its body to the line's left.
      expect(flag().right).toBeCloseTo(x, 1);
      expect(flag().left).toBeLessThan(x - 40);
      // The pole runs from the flag's top, not from under it.
      expect(Number(cursor()?.getAttribute('y1'))).toBeLessThanOrEqual(4);
    });

    it('flies ahead of the line where there is no room behind it, and stays inside the chart at both ends', () => {
      draw([slot(1, 0, 360)], at(0));
      expect(label()?.getAttribute('data-side')).toBe('ahead');
      expect(flag().left).toBeCloseTo(76, 1);
      expect(flag().right).toBeLessThanOrEqual(1000);
      draw([slot(1, 0, 360)], at(360));
      expect(label()?.getAttribute('data-side')).toBe('behind');
      expect(flag().right).toBeCloseTo(992, 1);
      expect(flag().left).toBeGreaterThanOrEqual(0);
    });

    it('is left off before the race starts and after it ends', () => {
      draw([slot(1, 0, 360)], at(-10));
      expect(cursor()).toBe(null);
      expect(label()).toBe(null);
      draw([slot(1, 0, 360)], at(400));
      expect(cursor()).toBe(null);
    });
  });

  it("gives each chart its own patterns, so one never draws with another's", () => {
    const done = bars([slot(1, 0, 120, { state: 'done' })]);
    act(() =>
      render(
        <>
          <PlanBars d={detail()} bars={done} />
          <PlanBars d={detail()} bars={done} />
        </>,
        host,
      ),
    );
    const charts = [...host.querySelectorAll('svg')];
    const fills = charts.map((svg) =>
      svg.querySelector('[data-slot="1"] rect[fill^="url(#done-hatch-"]')?.getAttribute('fill'),
    );
    expect(fills[0]).not.toBe(fills[1]);
    charts.forEach((svg, i) =>
      expect(svg.querySelector(`pattern[id="${fills[i]!.slice(5, -1)}"]`)).not.toBe(null),
    );
  });
});
