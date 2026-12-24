import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OverlayUtility } from '@iracing-engineer/types';
import { UtilityPanel } from './utility-panel';

const KEY = 'iengineer.overlayEditor.utilityGroups';

describe('UtilityPanel', () => {
  let host: HTMLDivElement;
  let onInsert: ReturnType<typeof vi.fn<(entry: OverlayUtility) => void>>;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.append(host);
    onInsert = vi.fn<(entry: OverlayUtility) => void>();
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  const mount = () => act(() => render(<UtilityPanel onInsert={onInsert} />, host));
  const heading = (label: string) =>
    host.querySelector(`section[aria-label="${label}"] button[aria-expanded]`) as HTMLButtonElement;
  const entry = (group: string, name: string) =>
    [...host.querySelectorAll(`section[aria-label="${group}"] li button`)].find(
      (b) => b.firstElementChild?.textContent === name,
    ) as HTMLButtonElement | undefined;
  const press = (el: HTMLElement | undefined) => act(() => el?.click());

  it('lists the groups in order, closed, with their counts', async () => {
    await mount();
    const headings = [...host.querySelectorAll('button[aria-expanded]')];
    expect(headings.map((h) => h.textContent?.replace(/^[▸▾]/, ''))).toEqual([
      'Charts3',
      'App filters8',
      expect.stringMatching(/^Tags\d+$/),
      'Loop variables7',
      expect.stringMatching(/^Tests\d+$/),
      expect.stringMatching(/^Filters\d+$/),
      'Functions3',
    ]);
    expect(headings.every((h) => h.getAttribute('aria-expanded') === 'false')).toBe(true);
    expect(host.querySelector('li')).toBeNull();
  });

  it('opens a group on a click and remembers it', async () => {
    await mount();
    await press(heading('App filters'));
    expect(heading('App filters').getAttribute('aria-expanded')).toBe('true');
    expect(entry('App filters', 'hms')).toBeDefined();
    expect(JSON.parse(localStorage.getItem(KEY) ?? '[]')).toEqual(['app-filters']);
  });

  it('closes an open group on a second click', async () => {
    await mount();
    await press(heading('Tests'));
    await press(heading('Tests'));
    expect(entry('Tests', 'number')).toBeUndefined();
    expect(JSON.parse(localStorage.getItem(KEY) ?? '[]')).toEqual([]);
  });

  it('opens the groups remembered from before', async () => {
    localStorage.setItem(KEY, JSON.stringify(['filters', 'nonsense']));
    await mount();
    expect(heading('Filters').getAttribute('aria-expanded')).toBe('true');
    expect(heading('Tags').getAttribute('aria-expanded')).toBe('false');
  });

  it('starts closed when the remembered value is not JSON', async () => {
    localStorage.setItem(KEY, '{');
    await mount();
    expect(heading('Filters').getAttribute('aria-expanded')).toBe('false');
  });

  it('shows the signature beside the name and the description and example as the tooltip', async () => {
    await mount();
    await press(heading('Filters'));
    const round = entry('Filters', 'round');
    expect(round?.textContent).toBe('roundround(precision, method)');
    expect(round?.title).toBe(
      'Rounds a number (method: common, floor, ceil). 3.4567 | round(2) → 3.46',
    );
  });

  it('hands the clicked entry to onInsert', async () => {
    await mount();
    await press(heading('App filters'));
    await press(entry('App filters', 'hms'));
    expect(onInsert).toHaveBeenCalledWith(
      expect.objectContaining({ group: 'app-filters', name: 'hms' }),
    );
  });
});
