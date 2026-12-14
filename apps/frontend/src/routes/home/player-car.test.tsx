import '@tkottke90/theme-hexagon-tactical';
import type { DashboardDTO } from '@iracing-engineer/types';
import { render } from 'preact';
import { afterEach, describe, expect, it } from 'vitest';
import { samples } from '@/dashboard/samples';
import type { DashboardSnapshot } from '@/models/dashboard.model';
import { LOGIN_URL, UnauthorizedError } from '@/services/api';
import { PlayerCar } from './player-car';

function ready(dashboard: DashboardDTO): DashboardSnapshot {
  return { dashboard, status: 'ready', error: null, receivedAt: 0 };
}

describe('PlayerCar', () => {
  let host: HTMLDivElement;

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  function mount(snapshot: DashboardSnapshot) {
    host = document.createElement('div');
    document.body.append(host);
    render(<PlayerCar snapshot={snapshot} />, host);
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
        telemetry: { ...samples.live.telemetry, position: null, lap: null, fuelLevel: null, fuelPct: null },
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
    expect(host.textContent).toContain('No session. Waiting for a racing client to publish telemetry.');
    expect(host.querySelector('theme-counter')).toBeNull();
  });

  it('says it is connecting before the first answer', () => {
    mount({ dashboard: null, status: 'loading', error: null, receivedAt: null });
    expect(host.textContent).toContain('Connecting to the server');
    expect(host.querySelector('theme-counter')).toBeNull();
  });

  it('says the server cannot be reached when there is nothing to show', () => {
    mount({ dashboard: null, status: 'error', error: new Error('offline'), receivedAt: null });
    expect(host.textContent).toContain("Can't reach the server");
  });

  it('keeps the last values, marked, when the server becomes unreachable', () => {
    mount({ ...ready(samples.live), status: 'error', error: new Error('offline') });
    expect(readouts()).toEqual(['P3', '12', '42.1']);
    expect(alertTag()).toBe('Server unreachable');
  });

  it('offers sign-in again after a failed sign-in', () => {
    mount({ dashboard: null, status: 'error', error: new UnauthorizedError(), receivedAt: null });
    expect(host.textContent).toContain('Sign-in failed.');
    expect(host.querySelector('a')?.getAttribute('href')).toBe(LOGIN_URL);
  });
});
