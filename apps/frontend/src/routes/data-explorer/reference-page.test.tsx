import { CONCEPTS, EXPLORE_SOURCE_DOCS, overlayFieldGroups } from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CATALOGUE } from '@/testing/explore';
import { ReferencePage } from './reference-page';

const api = vi.hoisted(() => ({ catalogue: vi.fn() }));

vi.mock('preact-iso', () => ({
  useLocation: () => ({ path: '/data-explorer/reference', query: {}, route: vi.fn() }),
}));
vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({
    subHeader,
    children,
  }: {
    subHeader?: ComponentChildren;
    children?: ComponentChildren;
  }) => (
    <div>
      {subHeader}
      {children}
    </div>
  ),
}));
vi.mock('@/services/explore.service', () => ({ exploreApi: api }));

describe('ReferencePage', () => {
  const host = document.createElement('div');
  const flush = async () => {
    for (let i = 0; i < 3; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
  };
  const mount = async () => {
    act(() => render(<ReferencePage />, host));
    await flush();
  };
  const search = (text: string) =>
    act(() => {
      const input = host.querySelector<HTMLInputElement>(
        'input[aria-label="Search the reference"]',
      )!;
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const indexLinks = () =>
    [...host.querySelectorAll('nav[aria-label="Reference index"] a')].map((a) =>
      a.getAttribute('href'),
    );
  const row = (id: string) => host.querySelector<HTMLTableRowElement>(`tr#${id}`);

  beforeEach(() => {
    document.body.appendChild(host);
    api.catalogue.mockReset().mockResolvedValue(CATALOGUE);
    history.replaceState(null, '', '/data-explorer/reference');
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
    vi.restoreAllMocks();
  });

  it('indexes every source, the query parts, every concept and the overlay groups', async () => {
    await mount();
    const links = indexLinks();
    expect(links).toEqual([
      ...EXPLORE_SOURCE_DOCS.map((s) => `#source-${s.name}`),
      '#building-groups',
      '#building-axes',
      '#building-aggregations',
      '#building-layers',
      ...CONCEPTS.map((c) => `#concept-${c.id}`),
      '#chart-compare_chart',
      '#chart-stint_chart',
      '#chart-line_chart',
      ...overlayFieldGroups().map((g) => `#overlay-${g.name}`),
    ]);
    expect(links).toContain('#overlay-metrics');
  });

  it('documents both chart functions with their arguments', async () => {
    await mount();

    expect(host.querySelector('#chart-compare_chart')!.textContent).toContain(
      'compare_chart(metric=',
    );
    expect(host.querySelector('#chart-stint_chart')!.textContent).toContain('stint_chart(metric=');
    for (const name of ['metric', 'who', 'last', 'legend', 'width, height', 'title'])
      expect([...host.querySelectorAll('li code')].map((c) => c.textContent)).toContain(name);
  });

  it('says once that a chart is drawn when the overlay loads', async () => {
    await mount();

    const section = host.querySelector('section[aria-labelledby="overlay-charts"]')!;
    expect(section.textContent!.split('Refresh browser when scene becomes active')).toHaveLength(2);
  });

  it('keeps the charts when the search names one of their arguments', async () => {
    await mount();

    search('classAhead');

    expect(host.querySelector('#chart-compare_chart')).not.toBeNull();
  });

  it('gives every index link an entry to land on', async () => {
    await mount();
    for (const href of indexLinks())
      expect(host.querySelector(`[id="${href!.slice(1)}"]`), href!).not.toBeNull();
    expect(host.querySelector('#overlay-fields')).not.toBeNull();
  });

  it("shows a field's unit, aggregations from the server's catalogue, data kind and note", async () => {
    await mount();
    const gap = row('field-car_samples-gap_ahead')!;
    const cells = [...gap.querySelectorAll('td')].map((td) => td.textContent);
    expect(cells[0]).toBe('Gap aheadgap_ahead');
    expect(cells[1]).toBe('s');
    expect(cells[2]).toBe('avg · min · max · count · percentile');
    expect(cells[3]).toBe('field data');
    expect(cells[4]).toContain('a negative difference counts as 0');
    expect(row('field-laps-fuel_used')!.querySelectorAll('td')[3].textContent).toBe('car data');
  });

  it('shows a dash for aggregations when the catalogue did not load', async () => {
    api.catalogue.mockRejectedValue(new Error('down'));
    await mount();
    expect(row('field-laps-lap_time')!.querySelectorAll('td')[2].textContent).toBe('—');
  });

  it('links "Try it" to the explorer with the field and its first aggregation', async () => {
    await mount();
    const link = [...row('field-car_samples-gap_ahead')!.querySelectorAll('a')].find(
      (a) => a.textContent === 'Try it ↗',
    )!;
    const url = new URL(link.getAttribute('href')!, 'http://x');
    expect(url.pathname).toBe('/data-explorer');
    expect(JSON.parse(url.searchParams.get('q')!)).toEqual({
      source: 'car_samples',
      field: 'gap_ahead',
      aggregation: 'avg',
      sessions: [],
      filter: {},
      window: { kind: 'all' },
      groupBy: [],
    });
  });

  it('narrows to the gap fields and the concepts that mention gaps when searching "gap"', async () => {
    await mount();
    search('GAP');
    expect(row('field-car_samples-gap_ahead')).not.toBeNull();
    expect(row('field-car_samples-position')).toBeNull();
    expect(host.querySelector('#source-laps')).toBeNull();
    expect(host.querySelector('#concept-no-data')).not.toBeNull();
    expect(host.querySelector('#concept-sessions')).toBeNull();
  });

  it('says nothing matches when the search finds nothing', async () => {
    await mount();
    search('zzqx');
    expect(host.textContent).toContain("Nothing matches 'zzqx'");
    expect(host.querySelector('nav[aria-label="Reference index"]')).toBeNull();
  });

  it('lists each overlay group and the metric aliases', async () => {
    await mount();
    const session = host.querySelector('#overlay-session')!;
    expect(session.textContent).toContain('session.');
    const metrics = host.querySelector('#overlay-metrics')!.textContent!;
    expect(metrics).toContain('metrics.<slug>.<alias>');
    expect(metrics).toContain('teammates');
    expect(metrics).toContain('classLeader');
  });

  it('shows the index, each source, concept and overlay group on a panel', async () => {
    await mount();
    const panelIds = [
      'source-car_samples',
      'building-groups',
      `concept-${CONCEPTS[0].id}`,
      'overlay-metrics',
    ];
    for (const id of panelIds)
      expect(host.querySelector(`[id="${id}"]`)!.classList.contains('ht-plate'), id).toBe(true);
    expect(
      host.querySelector('nav[aria-label="Reference index"]')!.parentElement!.className,
    ).toContain('ht-plate');
  });

  it('gives each field a card for phone widths', async () => {
    await mount();
    const cards = host.querySelector('ul[aria-label="Car samples fields"]')!;
    expect(cards.className).toContain('md:hidden');
    expect(cards.querySelectorAll('li')).toHaveLength(
      EXPLORE_SOURCE_DOCS.find((s) => s.name === 'car_samples')!.fields.length,
    );
  });

  it('scrolls to the entry the hash names once loaded', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    history.replaceState(null, '', '/data-explorer/reference#concept-picks');
    await mount();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(host.querySelector('#concept-picks'));
  });

  it('stays at the top for an unknown hash', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    history.replaceState(null, '', '/data-explorer/reference#nowhere');
    await mount();
    expect(scroll).not.toHaveBeenCalled();
  });
});
