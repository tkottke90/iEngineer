import type { ExploreQuery } from '@iracing-engineer/types';
import { signal, type Signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CATALOGUE, SESSIONS } from '@/testing/explore';
import { DEFAULT_QUERY } from './explore-query.utils';
import { PipelineBar } from './pipeline-bar';

describe('PipelineBar', () => {
  const host = document.createElement('div');
  let query: Signal<ExploreQuery>;
  const onView = vi.fn();

  const onFlags = vi.fn();
  const onYRange = vi.fn();
  const CARS = [{ carIdx: 3, carNumber: '23', teamName: 'Apex', carClassName: 'GT3' }];
  const mount = (q: ExploreQuery = DEFAULT_QUERY, view: 'stat' | 'table' | 'lines' = 'stat') => {
    query = signal(q);
    act(() => {
      render(
        <PipelineBar
          query={query}
          catalogue={CATALOGUE}
          sessions={SESSIONS}
          view={view}
          onView={onView}
          cars={CARS}
          flags="hide"
          onFlags={onFlags}
          autoY={[99.12345, 101.5]}
          field="lap_time"
          onYRange={onYRange}
        />,
        host,
      );
    });
  };
  const chip = (text: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button')].find((b) =>
      b.textContent?.includes(text),
    ) as HTMLButtonElement;
  const panel = () => host.querySelector('[role="dialog"]');
  const click = (el: Element) => act(() => (el as HTMLElement).click());
  const choose = (select: HTMLSelectElement, value: string) =>
    act(() => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  const check = (label: string) =>
    [...host.querySelectorAll('label')]
      .find((l) => l.textContent?.trim() === label)
      ?.querySelector('input') as HTMLInputElement;

  beforeEach(() => {
    document.body.appendChild(host);
    onView.mockReset();
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  it('shows a chip per stage', () => {
    mount();
    const labels = [...host.querySelectorAll('[role="toolbar"] button')].map((b) => b.textContent);
    expect(labels).toEqual([
      'fromlaps · lap time',
      'sessionsnewest session',
      'wherevalid for pace',
      '+ filter',
      '+ group',
      'aggregateavg',
      'axisnone',
      'showstat',
    ]);
  });

  it.each([
    ['from', 'Edit from'],
    ['sessions', 'Edit sessions'],
    ['+ filter', 'Edit where'],
    ['+ group', 'Edit group'],
    ['aggregate', 'Edit aggregate'],
    ['axis', 'Edit axis'],
    ['show', 'Edit show'],
  ])('opens the %s editor from its chip', (text, label) => {
    mount();
    click(chip(text));
    expect(panel()?.getAttribute('aria-label')).toBe(label);
    expect(chip(text).getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps one editor open at a time', () => {
    mount();
    click(chip('from'));
    click(chip('axis'));
    expect(host.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(panel()?.getAttribute('aria-label')).toBe('Edit axis');
  });

  it('closes the editor when its chip is pressed again', () => {
    mount();
    click(chip('from'));
    click(chip('from'));
    expect(panel()).toBeNull();
  });

  it('closes on Escape and gives the chip its focus back', () => {
    mount();
    click(chip('axis'));
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(chip('axis'));
  });

  it('closes on a click outside', () => {
    mount();
    click(chip('axis'));
    act(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(panel()).toBeNull();
  });

  it('stays open on a click inside the editor', () => {
    mount();
    click(chip('axis'));
    act(() => {
      panel()!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(panel()).not.toBeNull();
  });

  it('changes only the axis from the axis editor', () => {
    mount();
    click(chip('axis'));
    choose(panel()!.querySelector('select')!, 'lap');
    expect(query.value).toEqual({ ...DEFAULT_QUERY, axis: 'lap' });
  });

  it('offers the sources and fields the catalogue lists', () => {
    mount();
    click(chip('from'));
    const [source, field] = panel()!.querySelectorAll('select');
    expect([...source.options].map((o) => o.value)).toEqual([
      'laps',
      'car_samples',
      'telemetry_samples',
    ]);
    expect([...field.options].map((o) => o.textContent)).toEqual([
      'lap time',
      'fuel used (your cars)',
    ]);
  });

  it('prunes what a new source does not allow', () => {
    mount({ ...DEFAULT_QUERY, groupBy: ['car'] });
    click(chip('from'));
    choose(panel()!.querySelector('select')!, 'telemetry_samples');
    expect(query.value).toMatchObject({
      source: 'telemetry_samples',
      field: 'speed',
      groupBy: [],
      filter: {},
    });
  });

  it("offers only the source's dimensions to group by", () => {
    mount({ ...DEFAULT_QUERY, source: 'telemetry_samples', field: 'speed', filter: {} });
    click(chip('+ group'));
    expect([...panel()!.querySelectorAll('label')].map((l) => l.textContent?.trim())).toEqual([
      'driver',
      'session',
    ]);
  });

  it('adds a group from the group editor', () => {
    mount();
    click(chip('+ group'));
    act(() => check('driver').click());
    expect(query.value.groupBy).toEqual(['driver']);
  });

  it('shows the session group locked when comparing sessions', () => {
    mount({ ...DEFAULT_QUERY, sessions: ['902:0', '901:0'] });
    expect(chip('group')?.textContent).toBe('groupsession');
    click(chip('+ group'));
    expect(check('session').checked).toBe(true);
    expect(check('session').disabled).toBe(true);
  });

  it('lets no more sessions be chosen than the limit', () => {
    mount();
    click(chip('sessions'));
    act(() => check('Spa · 17 Dec').click());
    expect(query.value.sessions).toEqual(['902:0']);
  });

  it('sets a filter to any as an explicit null', () => {
    mount();
    click(chip('where'));
    const pace = [...panel()!.querySelectorAll('label')].find((l) =>
      l.textContent?.startsWith('valid for pace'),
    )!;
    choose(pace.querySelector('select')!, '');
    expect(query.value.filter).toEqual({ validForPace: null });
  });

  it('offers the views the shape allows and passes the choice on', () => {
    mount({ ...DEFAULT_QUERY, groupBy: ['driver'] }, 'table');
    click(chip('show'));
    const views = [...panel()!.querySelectorAll('button')];
    expect(views.map((b) => b.textContent)).toEqual(['table', 'bars']);
    click(views[1]);
    expect(onView).toHaveBeenCalledWith('bars');
  });

  describe('hints', () => {
    const hints = () => [...panel()!.querySelectorAll('p')].map((p) => p.textContent);
    const ref = (label: string) =>
      panel()!.querySelector<HTMLAnchorElement>(`a[aria-label="${label}"]`)?.getAttribute('href');

    it("describes the source and the field, with the field's unit and a link to its entry", () => {
      mount();
      click(chip('from'));
      expect(hints()).toEqual([
        'One row per car per completed lap, with the driver who drove it.',
        's · How long the lap took. More ↗',
      ]);
      const more = [...panel()!.querySelectorAll('a')].find((a) => a.textContent === 'More ↗')!;
      expect(more.getAttribute('href')).toBe('/data-explorer/reference#field-laps-lap_time');
    });

    it('marks a car-data field', () => {
      mount({ ...DEFAULT_QUERY, field: 'fuel_used' });
      click(chip('from'));
      expect(hints()[1]).toBe('L · Fuel burned over the lap. · car data More ↗');
    });

    it('links valid laps, relative picks and the last stint to their concepts', () => {
      mount({ ...DEFAULT_QUERY, window: { kind: 'lastStint' } });
      click(chip('where'));
      expect(ref('Valid laps')).toBe('/data-explorer/reference#concept-valid-laps');
      expect(ref('Relative picks')).toBe('/data-explorer/reference#concept-picks');
      expect(ref('Stints')).toBe('/data-explorer/reference#concept-stints');
    });

    it('describes the chosen aggregation and the options set', () => {
      mount({ ...DEFAULT_QUERY, axis: 'lap', rolling: 3 });
      click(chip('aggregate'));
      expect(hints()).toEqual([
        'The mean of the values.',
        'Each point aggregates the last N steps of the axis, smoothing the line.',
      ]);
    });

    it('describes the chosen axis, and links lap distance to its concept', () => {
      mount({
        ...DEFAULT_QUERY,
        source: 'car_samples',
        field: 'gap_ahead',
        filter: {},
        axis: 'lapDistance',
      });
      click(chip('axis'));
      expect(hints()[0]).toContain('Along the lap in tenths');
      expect(ref('Lap distance')).toBe('/data-explorer/reference#concept-lap-distance');
    });

    it('titles each group and marker with what it does', () => {
      mount({ ...DEFAULT_QUERY, axis: 'lap', groupBy: ['car'] }, 'lines');
      click(chip('group'));
      expect(
        [...panel()!.querySelectorAll('label')].find((l) => l.textContent === 'stint')!.title,
      ).toContain('One group per stint');
      expect(ref('Groups')).toBe('/data-explorer/reference#building-groups');
      click(chip('layers'));
      expect(
        [...panel()!.querySelectorAll('label')].find((l) => l.textContent === 'Pit stops')!.title,
      ).toBe('A tick where each car stopped, with how long it took.');
    });
  });

  it('shows a Layers chip once there is an axis', () => {
    mount({ ...DEFAULT_QUERY, axis: 'lap', groupBy: ['car'], markers: ['pits'] }, 'lines');
    expect(chip('layers').textContent).toContain('pits');
    expect(chip('axis').textContent).toContain('lap');
  });

  it('picks relative cars and cars by number in the Where chip', () => {
    mount();
    click(chip('+ filter'));
    act(() => check('Car ahead').click());
    expect(query.value.filter.cars).toEqual(['ahead']);
    act(() => check('#23 · Apex · GT3').click());
    expect(query.value.filter.cars).toEqual(['ahead', 3]);
  });

  it('adds markers and a reference in the Layers chip', () => {
    mount({ ...DEFAULT_QUERY, axis: 'lap', groupBy: ['car'] }, 'lines');
    click(chip('layers'));
    act(() => check('Pit stops').click());
    expect(query.value.markers).toEqual(['pits']);
    choose(panel()!.querySelector('select')!, 'min');
    expect(query.value.reference).toEqual({ aggregation: 'min' });
  });

  it('offers no markers without car lines', () => {
    mount({ ...DEFAULT_QUERY, axis: 'lap' }, 'lines');
    click(chip('layers'));
    expect(check('Pit stops').disabled).toBe(true);
  });

  it('offers the flagged-laps switch under Show when the lines are single laps of a car', () => {
    mount({ ...DEFAULT_QUERY, axis: 'lap', groupBy: ['car'] }, 'lines');
    click(chip('show'));
    const hollow = [...panel()!.querySelectorAll('button')].find(
      (b) => b.textContent === 'hollow',
    )!;
    act(() => hollow.click());
    expect(onFlags).toHaveBeenCalledWith('hollow');
  });

  it('starts a manual y scale at the range auto draws', () => {
    mount({ ...DEFAULT_QUERY, axis: 'lap' }, 'lines');
    click(chip('show'));
    click([...panel()!.querySelectorAll('button')].find((b) => b.textContent === 'manual')!);
    expect(onYRange).toHaveBeenCalledWith([99.123, 101.5]);
  });
});
