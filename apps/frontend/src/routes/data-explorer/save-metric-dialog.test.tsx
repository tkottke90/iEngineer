import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Outcome } from '@/models/overlay-list.model';
import { SaveMetricDialog, slugProblem, type MetricFormValues } from './save-metric-dialog';

describe('slugProblem', () => {
  it('accepts a template-safe slug that is free', () => {
    expect(slugProblem('fuel_lap', new Set())).toBeNull();
  });

  it('names a slug that is not template-safe', () => {
    expect(slugProblem('Fuel-Lap', new Set())).toMatch(/Lowercase/);
  });

  it("names a built-in's slug", () => {
    expect(slugProblem('best_lap', new Set())).toBe('A built-in metric has this slug');
  });

  it("names one of the caller's slugs", () => {
    expect(slugProblem('mine', new Set(['mine']))).toBe('One of your metrics has this slug');
  });
});

describe('SaveMetricDialog', () => {
  const host = document.createElement('div');
  let onSubmit: ReturnType<typeof vi.fn<(values: MetricFormValues) => Promise<Outcome<unknown>>>>;
  const onClose = vi.fn();

  const mount = (props: Partial<Parameters<typeof SaveMetricDialog>[0]> = {}) =>
    act(() =>
      render(
        <SaveMetricDialog
          mode="save"
          taken={new Set(['taken'])}
          onSubmit={onSubmit}
          onClose={onClose}
          {...props}
        />,
        host,
      ),
    );
  const input = (name: string) => host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  const type = (name: string, value: string) =>
    act(() => {
      input(name).value = value;
      input(name).dispatchEvent(new Event('input', { bubbles: true }));
    });
  const submit = () => act(async () => host.querySelector('form')!.requestSubmit());

  beforeEach(() => {
    document.body.appendChild(host);
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    onSubmit = vi
      .fn<(values: MetricFormValues) => Promise<Outcome<unknown>>>()
      .mockResolvedValue({ ok: true, value: {} });
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  it('derives the slug from the name until the slug is edited', () => {
    mount();
    type('name', 'Fuel per lap');
    expect(input('slug').value).toBe('fuel_per_lap');
    type('slug', 'fuel');
    type('name', 'Fuel per lap (valid)');
    expect(input('slug').value).toBe('fuel');
  });

  it('shows where overlays read it', () => {
    mount();
    type('name', 'Best');
    expect(host.textContent).toContain('metrics.best.player');
    expect(host.textContent).toContain('metrics.best.session');
  });

  it('says a taken slug as it is typed', () => {
    mount();
    type('slug', 'taken');
    expect(host.textContent).toContain('One of your metrics has this slug');
  });

  it('says the car and driver filters are left out', () => {
    mount({ dropped: ['sessions', 'cars', 'driverId'] });
    expect(host.textContent).toContain('The car and driver filter is left out');
  });

  it('says nothing is left out when only the sessions go', () => {
    mount({ dropped: ['sessions'] });
    expect(host.textContent).not.toContain('left out');
  });

  it('submits the name, slug and description', async () => {
    mount();
    type('name', ' Best lap ');
    type('slug', 'best_mine');
    type('description', 'Fastest valid lap');
    await submit();
    expect(onSubmit).toHaveBeenCalledWith({
      name: 'Best lap',
      slug: 'best_mine',
      description: 'Fastest valid lap',
    });
  });

  it('refuses a taken slug without asking the server', async () => {
    mount();
    type('name', 'X');
    type('slug', 'taken');
    await submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'One of your metrics has this slug',
    );
  });

  it("shows the server's refusal and stays open", async () => {
    onSubmit.mockResolvedValue({ ok: false, message: 'you have 25 metrics' });
    mount();
    type('name', 'X');
    await submit();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('you have 25 metrics');
  });

  it('warns that a new slug breaks templates when renaming', () => {
    mount({ mode: 'rename', initial: { name: 'Fuel', slug: 'fuel', description: null } });
    expect(host.textContent).not.toContain('will need the new slug');
    type('slug', 'fuel_lap');
    expect(host.textContent).toContain('Templates that read metrics.fuel will need the new slug');
  });
});
