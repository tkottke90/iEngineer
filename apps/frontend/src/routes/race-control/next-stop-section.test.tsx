import type { NextStop, StrategySnapshot } from '@iracing-engineer/types';
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StopMarkState } from '@/services/stop-mark.service';
import { NextStopSection } from './next-stop-section';

const marksState = vi.hoisted(() => ({ current: null as unknown as StopMarkState }));
vi.mock('@/services/stop-mark.service', () => ({ useStopMarks: () => marksState.current }));

const NEXT: NextStop = {
  stintLaps: 24,
  stintSource: 'seen',
  fullStints: 6,
  fromLap: 588,
  currentLap: 605,
  pitLap: 612,
  lapsToGo: 7,
  basis: 'stint',
  needsLastStop: false,
  splashUnknown: false,
  ahead: [
    { lap: 612, inS: 720, raceTimeS: 72_720 },
    { lap: 636, inS: 3180, raceTimeS: 75_180 },
  ],
  moreAfter: 4,
  noMoreStops: false,
  lastStop: { lap: 588, durationS: 54.2, mark: 'fill', auto: false, litres: null },
  figures: {
    fuelPerLap: { yours: 3, seen: 3.1 },
    lapTime: { yours: 100, seen: 118 },
    stintLaps: { yours: 25, seen: 24 },
  },
};

const snapshot = (next: Partial<NextStop> = {}) =>
  ({ pit: { nextStop: { ...NEXT, ...next }, lastStop: null } }) as unknown as StrategySnapshot;

describe('NextStopSection', () => {
  let host: HTMLDivElement;
  let save: ReturnType<typeof vi.fn>;
  let onFigures: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    host = document.body.appendChild(document.createElement('div'));
    save = vi.fn().mockResolvedValue(true);
    onFigures = vi.fn<() => void>();
    marksState.current = {
      saving: signal(false),
      error: signal(null),
      save,
    } as unknown as StopMarkState;
  });
  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  const mount = (s: StrategySnapshot) => {
    act(() => render(null, host));
    act(() =>
      render(
        <NextStopSection
          strategy={signal(s)}
          scope={signal({ sessionKey: '77:0', carIdx: 3, isAdmin: false })}
          onFigures={onFigures}
        />,
        host,
      ),
    );
  };
  const text = () => host.textContent ?? '';
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === label)!;
  const submit = async (form: string, field: string, value: string) => {
    const el = host.querySelector(`form[aria-label="${form}"]`) as HTMLFormElement;
    (el.elements.namedItem(field) as HTMLInputElement).value = value;
    await act(async () => el.requestSubmit());
  };

  it('counts down to the next stop and lists the ones after it', () => {
    mount(snapshot());
    expect(host.querySelector('.ht-readout')!.textContent).toBe('7');
    expect(text()).toContain('lap ~612 · about 12:00');
    expect(text()).toContain('stopped lap 588');
    expect(text()).toContain('17 of 24 laps');
    expect(text()).toContain('From our last 6 stints');
    expect(text()).toContain('About 4 more to the finish');
    expect([...host.querySelectorAll('tbody tr')].map((r) => r.textContent)).toEqual([
      'Next~6120:1220:12',
      '+1~6360:5320:53',
    ]);
    expect(host.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('71');
  });

  it('says the stop is due, or that there are no more', () => {
    mount(snapshot({ lapsToGo: 0 }));
    expect(host.querySelector('.ht-readout')!.textContent).toBe('NOW');
    mount(snapshot({ noMoreStops: true, pitLap: null, lapsToGo: null, ahead: [] }));
    expect(host.querySelector('.ht-readout')!.textContent).toBe('FINISH');
    expect(text()).toContain('No more stops');
  });

  it('asks for the figures when there is nothing to go on', () => {
    mount(snapshot({ stintLaps: null, stintSource: null, pitLap: null, lapsToGo: null }));
    act(() => button('Enter figures').click());
    expect(onFigures).toHaveBeenCalled();
  });

  it('takes the last stop lap when we joined part-way through', async () => {
    mount(snapshot({ needsLastStop: true, pitLap: null, lapsToGo: null, lastStop: null }));
    expect(text()).toContain('Next stop unknown');
    await submit('Last stop lap', 'lap', '588');
    expect(save).toHaveBeenCalledWith({
      sessionKey: '77:0',
      carIdx: 3,
      lap: 588,
      mark: 'entered',
    });
  });

  it('marks the last stop as a splash or as taking no fuel', async () => {
    mount(snapshot());
    act(() => button('Splash').click());
    await submit('Splash', 'litres', '12');
    expect(save).toHaveBeenLastCalledWith({
      sessionKey: '77:0',
      carIdx: 3,
      lap: 588,
      mark: 'splash',
      litres: 12,
    });
    await act(async () => button('Took no fuel').click());
    expect(save).toHaveBeenLastCalledWith({
      sessionKey: '77:0',
      carIdx: 3,
      lap: 588,
      mark: 'none',
    });
  });

  it('lets the short-stop rule be overruled and a mark be undone', async () => {
    const last = { ...NEXT.lastStop!, mark: 'none' as const };
    mount(snapshot({ lastStop: { ...last, auto: true } }));
    await act(async () => button('It was a fill').click());
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ mark: 'fill' }));
    mount(snapshot({ lastStop: last }));
    await act(async () => button('Undo').click());
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ mark: null }));
  });
});
