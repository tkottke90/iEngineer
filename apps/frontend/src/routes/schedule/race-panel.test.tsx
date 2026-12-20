import '@tkottke90/theme-hexagon-tactical';
import { NO_ACTUALS, type ActualStop, type ScheduleActuals } from '@iracing-engineer/types';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { durationText, RacePanel, stopTag } from './race-panel';

const TOM = { userId: 1, name: 'Tom' };
const BEN = { userId: 2, name: 'Ben' };

const stop = (over: Partial<ActualStop> = {}): ActualStop => ({
  lap: 28,
  enteredAt: '2027-01-23T13:00:00.000Z',
  exitedAt: '2027-01-23T13:01:05.000Z',
  durationS: 65,
  kind: 'ordinary',
  repair: null,
  change: null,
  manual: null,
  ...over,
});

const actuals = (over: Partial<ScheduleActuals> = {}): ScheduleActuals => ({
  ...NO_ACTUALS,
  session: '9001:2',
  lapsByDriver: [
    { driver: TOM, laps: 58 },
    { driver: BEN, laps: 12 },
  ],
  ...over,
});

describe('RacePanel', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
  });

  afterEach(() => {
    render(null, host);
    host.remove();
    vi.useRealTimers();
  });

  const section = (label: string) => host.querySelector(`section[aria-label="${label}"]`);

  it('lists laps per driver, and says when there are no stops yet', () => {
    render(<RacePanel actuals={actuals()} />, host);
    expect(section('Laps per driver')?.textContent).toContain('Tom58');
    expect(section('Pit stops')?.textContent).toContain('No stops yet.');
  });

  it('tags each stop by its kind, newest first', () => {
    render(
      <RacePanel
        actuals={actuals({
          stops: [
            stop(),
            stop({
              enteredAt: '2027-01-23T14:00:00.000Z',
              kind: 'driver_change',
              change: { from: TOM, to: BEN },
              repair: { certainty: 'probable', leftS: null, optLeftS: null },
            }),
          ],
        })}
      />,
      host,
    );
    const lines = [...section('Pit stops')!.querySelectorAll('li')].map((li) => li.textContent);
    expect(lines[0]).toContain('Driver change · Tom → Ben · Repair · probable');
    expect(lines[1]).toContain('Stop');
    expect(lines[1]).toContain('1:05');
  });

  it('counts a stop under way up between fetches', async () => {
    vi.useFakeTimers();
    await act(() => {
      render(
        <RacePanel actuals={actuals({ stops: [stop({ exitedAt: null, durationS: 30 })] })} />,
        host,
      );
    });
    expect(section('Pit stops')?.textContent).toContain('0:30');
    expect(section('Pit stops')?.textContent).toContain('in the pits');
    await act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(section('Pit stops')?.textContent).toContain('0:35');
  });

  it('shows incidents and gaps only when there are some', () => {
    render(<RacePanel actuals={actuals()} />, host);
    expect(section('Incidents')).toBe(null);
    render(
      <RacePanel
        actuals={actuals({
          incidents: [
            {
              startedAt: '2027-01-23T13:20:00.000Z',
              endedAt: '2027-01-23T13:30:00.000Z',
              durationS: 600,
              tow: { confirmed: true },
              stopEnteredAt: '2027-01-23T13:22:00.000Z',
            },
          ],
          gaps: [
            { from: '2027-01-23T13:40:00.000Z', to: '2027-01-23T13:45:00.000Z', durationS: 300 },
          ],
        })}
      />,
      host,
    );
    expect(section('Incidents')?.textContent).toContain('Tow (confirmed) and repair');
    expect(section('Incidents')?.textContent).toContain('10:00');
    expect(section('Telemetry gaps')?.textContent).toContain('(5:00)');
  });

  it('formats durations and repair time left', () => {
    expect(durationText(3750)).toBe('1:02:30');
    expect(
      stopTag(
        stop({ kind: 'repair', repair: { certainty: 'confirmed', leftS: 245, optLeftS: null } }),
      ),
    ).toBe('Repair · confirmed · 4:05 repair left');
  });
});
