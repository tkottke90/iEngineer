import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldsPanel } from './fields-panel';
import type { OverlayDataState } from './use-overlay-data';

const DATA = {
  meta: { schemaVersion: 1, dataVersion: 42, sessionActive: true },
  standings: [
    { name: 'Hansen', carNumber: '12' },
    { name: 'Kato', carNumber: '31' },
  ],
};

describe('FieldsPanel', () => {
  let host: HTMLDivElement;
  let onInsert: ReturnType<typeof vi.fn<(text: string) => void>>;
  const state = signal<OverlayDataState>('ready');
  const data = signal<unknown>(DATA);

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    onInsert = vi.fn<(text: string) => void>();
    state.value = 'ready';
    data.value = DATA;
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  const mount = () =>
    act(() => render(<FieldsPanel data={data} state={state} onInsert={onInsert} />, host));
  const open = (path: string) =>
    act(() => {
      (host.querySelector(`button[aria-label="Open ${path}"]`) as HTMLButtonElement).click();
    });
  const leaf = (path: string) =>
    host.querySelector(`button[title="${path}"]`) as HTMLButtonElement | null;
  const search = (text: string) =>
    act(() => {
      const input = host.querySelector('input[type="search"]') as HTMLInputElement;
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

  it('links to the full overlay field reference', () => {
    mount();
    const link = [...host.querySelectorAll('a')].find((a) => a.textContent === 'Full reference ↗')!;
    expect(link.getAttribute('href')).toBe('/data-explorer/reference#overlay-fields');
  });

  it('starts with the top-level branches closed', () => {
    mount();
    const top = [...host.querySelectorAll('[role="tree"] > li')].map((li) =>
      li.getAttribute('aria-expanded'),
    );
    expect(top.length).toBeGreaterThan(3);
    expect(top.every((e) => e === 'false')).toBe(true);
    expect(leaf('meta.dataVersion')).toBeNull();
  });

  it('opens a branch to show its fields with their values', () => {
    mount();
    open('meta');
    expect(leaf('meta.dataVersion')?.textContent).toContain('dataVersion');
    expect(leaf('meta.dataVersion')?.textContent).toContain('42');
  });

  it('counts the items of a list and shows its first item', () => {
    mount();
    expect(host.querySelector('button[aria-label="Open standings"]')?.textContent).toContain(
      '2 items',
    );
    open('standings');
    expect(leaf('standings[].name')?.textContent).toContain('"Hansen"');
  });

  it('inserts a field at the cursor', () => {
    mount();
    open('meta');
    act(() => leaf('meta.dataVersion')!.click());
    expect(onInsert).toHaveBeenCalledWith('{{ meta.dataVersion }}');
  });

  it('inserts a loop for a field inside a list', () => {
    mount();
    open('standings');
    act(() => leaf('standings[].name')!.click());
    expect(onInsert).toHaveBeenCalledWith('{% for d in standings %}{{ d.name }}{% endfor %}');
  });

  it("inserts a list's own loop from its loop button", () => {
    mount();
    act(() =>
      (host.querySelector('button[title="Loop over standings"]') as HTMLButtonElement).click(),
    );
    expect(onInsert).toHaveBeenCalledWith('{% for d in standings %}\n  {{ d }}\n{% endfor %}');
  });

  it('opens what matches the search and hides the rest', () => {
    mount();
    search('dataversion');
    expect(leaf('meta.dataVersion')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Open standings"]')).toBeNull();
  });

  it('says there is no live data without a session, and still lists the fields', () => {
    state.value = 'no-live';
    data.value = null;
    mount();
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      'No live data: start a session or switch the preview to Sample.',
    );
    open('meta');
    expect(leaf('meta.dataVersion')).not.toBeNull();
  });
});
