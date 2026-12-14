import '@tkottke90/theme-hexagon-tactical';
import type { DashboardDTO } from '@iracing-engineer/types';
import { render } from 'preact';
import { afterEach, describe, expect, it } from 'vitest';
import { samples } from '@/dashboard/samples';
import { PlayerCar } from './player-car';

describe('PlayerCar', () => {
  let host: HTMLDivElement;

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  function mount(dashboard: DashboardDTO) {
    host = document.createElement('div');
    document.body.append(host);
    render(<PlayerCar dashboard={dashboard} />, host);
  }

  function readouts() {
    return [...host.querySelectorAll('theme-counter')].map((el) => el.value);
  }

  it('shows position, lap and fuel while live', () => {
    mount(samples.live);
    expect(readouts()).toEqual(['P3', '12', '42.1']);
    expect(host.textContent).toContain('Sample Driver');
    expect(host.textContent).toContain('58%');
    expect(host.querySelector('[data-state="alert"]')).toBeNull();
  });

  it('shows an unknown value as a dash, never 0', () => {
    mount({
      ...samples.live,
      telemetry: { ...samples.live.telemetry, position: null, lap: null, fuelLevel: null, fuelPct: null },
    });
    expect(readouts()).toEqual(['—', '—', '—']);
    expect(host.textContent).not.toContain('%');
  });

  it('marks stale data with its age', () => {
    mount(samples.stale);
    expect(host.querySelector('[data-state="alert"]')?.textContent).toBe('Stale · 14s');
  });

  it('waits for a client when there is no session', () => {
    mount(samples.none);
    expect(host.textContent).toContain('No session. Waiting for a racing client to publish telemetry.');
    expect(host.querySelector('theme-counter')).toBeNull();
  });
});
