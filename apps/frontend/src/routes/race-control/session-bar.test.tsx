import {
  SessionFlags as F,
  type SessionState,
  type StrategySnapshot,
} from '@iracing-engineer/types';
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { countRenders } from '@/testing/render-count';
import { SessionBar } from './session-bar';

function session(over: Partial<SessionState> = {}): SessionState {
  return {
    sessionType: 'Race',
    sessionPhase: 'Racing',
    flags: F.green,
    lapsRemaining: 18,
    timeRemaining: null,
    weather: { tempCelsius: 24, humidity: 0.5, windSpeedMs: 2, skies: 'Clear' },
    ...over,
  } as SessionState;
}

describe('SessionBar', () => {
  const host = document.createElement('div');
  afterEach(() => act(() => render(null, host)));

  const bar = () => host.querySelector('section[aria-label="Session"]');
  const mount = (s: SessionState, hasHero = true, strategy: StrategySnapshot | null = null) =>
    render(
      <SessionBar session={signal(s)} hasHero={signal(hasHero)} strategy={signal(strategy)} />,
      host,
    );

  it('takes the colour of the flag out now', () => {
    mount(session({ flags: F.caution | F.cautionWaving, sessionPhase: 'Caution' }));
    expect(bar()?.getAttribute('data-flag')).toBe('caution');
    expect(bar()?.querySelector('.ht-flag')?.textContent).toBe('Caution');
  });

  it('shows the clock, the session and the weather', () => {
    mount(session());
    expect(bar()?.querySelector('[aria-label="Clock"]')?.textContent).toBe('18 laps to go');
    expect(bar()?.textContent).toContain('Race · Racing');
    expect(bar()?.textContent).toContain('Air 24°C · 50% · wind 2.0 m/s · Clear');
  });

  it('shows the time left and the estimated laps in a timed race', () => {
    const strategy = { fuel: { raceLapsRemaining: 14 } } as unknown as StrategySnapshot;
    mount(session({ lapsRemaining: null, timeRemaining: 1720 }), true, strategy);
    expect(bar()?.querySelector('[aria-label="Clock"]')?.textContent).toBe('28:40 left · ~14 laps');
  });

  it('shows no clock once the race is over', () => {
    mount(session({ flags: F.checkered, sessionPhase: 'PostRace', lapsRemaining: 0 }));
    expect(bar()?.querySelector('[aria-label="Clock"]')).toBeNull();
    expect(bar()?.textContent).toContain('Race · Finished');
  });

  it('tags the milestones', () => {
    mount(session({ flags: F.green | F.tenToGo | F.crossed }));
    expect(bar()?.textContent).toContain('10 to go');
    expect(bar()?.textContent).toContain('Halfway');
  });

  it('shows the flags out for our car', () => {
    mount(session({ flags: F.green | F.blue | F.repair }));
    const ours = [...(bar()?.querySelectorAll('[data-hero]') ?? [])].map((el) =>
      el.getAttribute('data-hero'),
    );
    expect(ours).toEqual(['blue', 'meatball']);
  });

  it('shows no flags for our car without a player car', () => {
    mount(session({ flags: F.green | F.blue }), false);
    expect(bar()?.querySelector('[data-hero]')).toBeNull();
  });

  it('updates only the clock text as the laps count down', () => {
    const live = signal<SessionState | null>(session());
    act(() =>
      render(<SessionBar session={live} hasHero={signal(true)} strategy={signal(null)} />, host),
    );
    const renders = countRenders();
    act(() => {
      live.value = session({ lapsRemaining: 17 });
    });
    renders.restore();
    expect(bar()?.querySelector('[aria-label="Clock"]')?.textContent).toBe('17 laps to go');
    expect(renders.of(SessionBar)).toBe(0);
  });
});
