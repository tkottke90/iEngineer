import '@tkottke90/theme-hexagon-tactical';
import type { DashboardDTO } from '@iracing-engineer/types';
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { samples } from '@/dashboard/samples';
import type { DashboardSnapshot } from '@/models/live-state.model';
import { LOGIN_URL, UnauthorizedError } from '@/services/api';
import { countRenders } from '@/testing/render-count';
import { PlayerCar, Readout } from './player-car';

function ready(dashboard: DashboardDTO): DashboardSnapshot {
  return { data: dashboard, status: 'ready', error: null, receivedAt: 0 };
}

describe('PlayerCar', () => {
  let host: HTMLDivElement;

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  function mount(snapshot: DashboardSnapshot) {
    host = document.createElement('div');
    document.body.append(host);
    render(<PlayerCar snapshot={signal(snapshot)} />, host);
  }

  function readouts() {
    return [...host.querySelectorAll('theme-counter')].map((el) => el.value);
  }

  function alertTag() {
    return host.querySelector('[data-state="alert"]')?.textContent;
  }

  it('shows position, lap and fuel while live', () => {
    mount(ready(samples.live));
    expect(readouts()).toEqual(['P3', '12', '42.1']);
    expect(host.textContent).toContain('Sample Driver');
    expect(host.textContent).toContain('58%');
    expect(alertTag()).toBeUndefined();
  });

  it('shows an unknown value as a dash, never 0', () => {
    mount(
      ready({
        ...samples.live,
        telemetry: {
          ...samples.live.telemetry,
          position: null,
          lap: null,
          fuelLevel: null,
          fuelPct: null,
        },
      }),
    );
    expect(readouts()).toEqual(['—', '—', '—']);
    expect(host.textContent).not.toContain('%');
  });

  it('marks stale data with its age', () => {
    mount(ready(samples.stale));
    expect(alertTag()).toBe('Stale · 14s');
  });

  it('waits for a client when there is no session', () => {
    mount(ready(samples.none));
    expect(host.textContent).toContain(
      'No session. Waiting for a racing client to publish telemetry.',
    );
    expect(host.querySelector('theme-counter')).toBeNull();
  });

  it('says it is connecting before the first answer', () => {
    mount({ data: null, status: 'loading', error: null, receivedAt: null });
    expect(host.textContent).toContain('Connecting to the server');
    expect(host.querySelector('theme-counter')).toBeNull();
  });

  it('says the server cannot be reached when there is nothing to show', () => {
    mount({ data: null, status: 'error', error: new Error('offline'), receivedAt: null });
    expect(host.textContent).toContain("Can't reach the server");
  });

  it('keeps the last values, marked, when the server becomes unreachable', () => {
    mount({ ...ready(samples.live), status: 'error', error: new Error('offline') });
    expect(readouts()).toEqual(['P3', '12', '42.1']);
    expect(alertTag()).toBe('Server unreachable');
  });

  it('offers sign-in again after a failed sign-in', () => {
    mount({ data: null, status: 'error', error: new UnauthorizedError(), receivedAt: null });
    expect(host.textContent).toContain('Sign-in failed.');
    expect(host.querySelector('a')?.getAttribute('href')).toBe(LOGIN_URL);
  });

  it('updates only the lap counter when only the lap changes', () => {
    host = document.createElement('div');
    document.body.append(host);
    const live = signal(ready(samples.live));
    act(() => render(<PlayerCar snapshot={live} />, host));
    const renders = countRenders();
    act(() => {
      live.value = ready({ ...samples.live, telemetry: { ...samples.live.telemetry, lap: 13 } });
    });
    renders.restore();
    expect(readouts()).toEqual(['P3', '13', '42.1']);
    expect(renders.of(Readout)).toBe(0);
    expect(renders.of(PlayerCar)).toBe(0);
  });
});
