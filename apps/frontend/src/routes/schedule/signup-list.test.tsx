import '@tkottke90/theme-hexagon-tactical';
import type { ActualPeriod, ScheduleDetail } from '@iracing-engineer/types';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_ACTUALS } from '@iracing-engineer/types';
import { ScheduleSetup, type ScheduleSetupApi } from '@/models/schedule-setup.model';
import { detail, forecast, member, MEMBER_CAN, NO_LINK } from '@/testing/schedules';
import { SignupList } from './signup-list';
import { TeamPanels, WarningsPanel } from './team-panels';

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

describe('SignupList', () => {
  let host: HTMLDivElement;
  let api: ScheduleSetupApi;
  let setup: ScheduleSetup;

  const mount = async (d: ScheduleDetail = detail()) => {
    api.getSchedule = vi.fn().mockResolvedValue(d);
    setup = new ScheduleSetup(4, api);
    await setup.load();
    await act(() =>
      render(
        <>
          <SignupList setup={setup} d={setup.detail.value!} />
          <TeamPanels setup={setup} d={setup.detail.value!} />
          <WarningsPanel d={setup.detail.value!} check={setup.check.value!} />
        </>,
        host,
      ),
    );
  };
  const rerender = () =>
    act(() =>
      render(
        <>
          <SignupList setup={setup} d={setup.detail.value!} />
          <TeamPanels setup={setup} d={setup.detail.value!} />
          <WarningsPanel d={setup.detail.value!} check={setup.check.value!} />
        </>,
        host,
      ),
    );
  const chip = (group: string, name: string) =>
    [...host.querySelectorAll<HTMLButtonElement>(`[aria-label="${group}"] button`)].find(
      (b) => b.getAttribute('aria-label') === name,
    )!;
  const slotNumbers = () =>
    [...host.querySelectorAll('ol[aria-label="Slots"] > li')].map((li) =>
      li.getAttribute('aria-label'),
    );
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    api = {
      getSchedule: vi.fn(),
      updateSchedule: vi.fn(),
      setScheduleStatus: vi.fn(),
      removeScheduleMember: vi.fn(),
      copySchedule: vi.fn(),
      deleteSchedule: vi.fn(),
      listScheduleChanges: vi.fn().mockResolvedValue({ groups: [], next: null }),
      setSchedulePosition: vi.fn().mockResolvedValue({ positions: [], replaced: null }),
      updateMyScheduleSettings: vi.fn(),
      undoScheduleChange: vi.fn().mockResolvedValue(detail()),
      restoreSchedulePositions: vi.fn().mockResolvedValue(detail()),
      applySchedulePlan: vi.fn(),
      replanSchedule: vi.fn(),
      listLinkSessions: vi.fn(),
      linkSchedule: vi.fn(),
      unlinkSchedule: vi.fn(),
      goLiveSchedule: vi.fn(),
      endScheduleRace: vi.fn(),
      getScheduleActuals: vi.fn().mockResolvedValue(NO_ACTUALS),
      getScheduleForecast: vi.fn().mockResolvedValue(forecast()),
      setScheduleCorrection: vi.fn(),
      removeScheduleCorrection: vi.fn(),
      setSchedulePin: vi.fn(),
      getScheduleAlerts: vi.fn(),
      setScheduleChannel: vi.fn(),
    };
  });

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  it('links to Generate a plan for whoever may generate', async () => {
    await mount();
    const link = [...host.querySelectorAll('a')].find((a) => a.textContent === 'Generate a plan');
    expect(link?.getAttribute('href')).toBe('/schedule/4/generate');
    render(null, host);
    await mount(
      detail({ status: 'live', can: { ...detail().can, generate: false, regenerate: false } }),
    );
    expect([...host.querySelectorAll('a')].some((a) => a.textContent === 'Generate a plan')).toBe(
      false,
    );
  });

  it('gives each slot an anchor the live view links to', async () => {
    await mount();
    expect(host.querySelector('#slot-2')?.getAttribute('aria-label')).toBe('Slot 2');
  });

  describe('what happened (actuals)', () => {
    const LINKED = { ...NO_LINK, state: 'linked' as const, sessionBase: '9001', carIdx: 7 };
    const period = (over: Partial<ActualPeriod>): ActualPeriod => ({
      slotNo: 1,
      driver: { userId: 1, name: 'Tom' },
      startedAt: '2027-01-23T12:00:00.000Z',
      endedAt: '2027-01-23T13:00:00.000Z',
      laps: 31,
      stintNos: [1],
      running: false,
      affectedByGap: false,
      spotter: { driver: null, manual: null },
      manual: {},
      stints: [],
      ...over,
    });
    const line = (n: number) =>
      host.querySelector(`[aria-label="Slot ${n}"] [aria-label="What happened"]`)?.textContent;

    it('says who drove each slot, the plan where it differs, and a gap', async () => {
      api.getScheduleActuals = vi.fn().mockResolvedValue({
        ...NO_ACTUALS,
        session: '9001:2',
        periods: [
          period({}),
          period({ slotNo: 2, driver: { userId: 2, name: 'Ben' }, affectedByGap: true }),
          period({ slotNo: 3, driver: null, endedAt: null, running: true, laps: 1 }),
        ],
      });
      await mount(detail({ link: LINKED, positions: [{ slotNo: 2, role: 'driver', userId: 1 }] }));
      expect(line(1)).toContain('Driven by Tom · 31 laps');
      expect(line(2)).toContain('Planned: Tom');
      expect(line(2)).toContain('Telemetry gap: check this stint');
      expect(line(3)).toContain('Now: driver unconfirmed · 1 lap so far');
    });

    it('says who spotted, as planned or set by hand, and marks what was corrected', async () => {
      const BY = { by: 'Ben', at: '2027-01-23T13:05:00.000Z' };
      api.getScheduleActuals = vi.fn().mockResolvedValue({
        ...NO_ACTUALS,
        session: '9001:2',
        periods: [
          period({ spotter: { driver: { userId: 2, name: 'Ben' }, manual: null } }),
          period({
            slotNo: 2,
            stintNos: [2],
            spotter: { driver: { userId: 1, name: 'Tom' }, manual: BY },
            manual: { driver: BY, slot: BY },
          }),
          period({ slotNo: 3, stintNos: [3] }),
        ],
      });
      await mount(detail({ link: LINKED }));
      expect(line(1)).toContain('Spotter: Ben (as planned)');
      expect(line(2)).toContain('Driven by Tom (manual)');
      expect(line(2)).toContain('Spotter: Tom (manual)');
      expect(line(2)).toContain('Slot set by hand');
      expect(line(3)).toContain('Spotter not set');
    });

    it('opens the Correct drawer on a slot and saves a field there', async () => {
      const corrected = {
        ...NO_ACTUALS,
        session: '9001:2',
        periods: [period({ driver: { userId: 2, name: 'Ben' }, stintNos: [4] })],
      };
      api.getScheduleActuals = vi.fn().mockResolvedValue({
        ...NO_ACTUALS,
        session: '9001:2',
        periods: [period({ stintNos: [4] })],
      });
      api.setScheduleCorrection = vi.fn().mockResolvedValue(corrected);
      await mount(detail({ link: LINKED }));
      await act(async () =>
        host
          .querySelector<HTMLButtonElement>(
            '[aria-label="Slot 1"] [aria-label="What happened"] button',
          )!
          .click(),
      );
      const drawer = document.querySelector('dialog[aria-label="Correct slot 1"]')!;
      expect(drawer).not.toBe(null);
      const driver = drawer.querySelector('select')!;
      driver.value = '2';
      await act(async () => {
        driver.dispatchEvent(new Event('change'));
      });
      await settle();
      expect(api.setScheduleCorrection).toHaveBeenCalledWith(4, {
        target: 'stint',
        key: '4',
        field: 'driver',
        value: 2,
      });
      expect(line(1)).toContain('Driven by Ben');
    });

    it('offers no Correct once the race is completed', async () => {
      api.getScheduleActuals = vi.fn().mockResolvedValue({
        ...NO_ACTUALS,
        session: '9001:2',
        periods: [period({})],
      });
      await mount(
        detail({ status: 'completed', link: LINKED, can: { ...MEMBER_CAN, setPosition: false } }),
      );
      expect(line(1)).toContain('Driven by Tom');
      expect(host.querySelector('[aria-label="What happened"] button')).toBe(null);
    });

    it('adds nothing before the race', async () => {
      await mount(detail());
      expect(line(1)).toBe(undefined);
      expect(api.getScheduleActuals).not.toHaveBeenCalled();
    });
  });

  describe('pins and locks (Docs/Specs/schedule-locks-pins.md)', () => {
    const slot = (n: number) => host.querySelector<HTMLLIElement>(`[aria-label="Slot ${n}"]`)!;
    const pinButton = (n: number) =>
      slot(n).querySelector<HTMLButtonElement>('button[title$="slot ' + n + '"]');

    it('pins a slot at once and shows it pinned', async () => {
      api.setSchedulePin = vi.fn().mockReturnValue(new Promise(() => {}));
      await mount();
      await act(async () => pinButton(2)!.click());
      expect(api.setSchedulePin).toHaveBeenCalledWith(4, 2, true);
      expect(pinButton(2)!.getAttribute('aria-pressed')).toBe('true');
      expect(slot(2).textContent).toContain('Pinned');
      expect(slot(2).hasAttribute('data-pinned')).toBe(true);
    });

    it('puts a refused pin back and says why', async () => {
      api.setSchedulePin = vi.fn().mockRejectedValue(new Error('Slot 2 has already been driven'));
      await mount(detail({ pins: [2] }));
      await act(async () => pinButton(2)!.click());
      await settle();
      expect(pinButton(2)!.getAttribute('aria-pressed')).toBe('true');
      expect(host.querySelector('[role="alert"]')).not.toBe(null);
    });

    it('shows a driven slot read-only, with no chips and no pin', async () => {
      await mount(
        detail({ lockedThrough: 1, positions: [{ slotNo: 1, role: 'driver', userId: 1 }] }),
      );
      expect(slot(1).textContent).toContain('Driven');
      expect(slot(1).querySelector('[role="group"][aria-label^="Driver"]')).toBe(null);
      expect(slot(1).textContent).toContain('Tom');
      expect(pinButton(1)).toBe(null);
      expect(pinButton(2)).not.toBe(null);
    });
  });

  it("shows each member's initials on the chip and their name to screen readers", async () => {
    await mount();
    const tom = chip('Driver, slot 2', 'Tom');
    expect(tom.textContent).toBe('TO');
    expect(tom.title).toBe('Set Tom');
  });

  it('sets a name with one tap and shows it at once', async () => {
    api.setSchedulePosition = vi.fn().mockReturnValue(new Promise(() => {}));
    await mount();
    await act(async () => chip('Driver, slot 2', 'Tom').click());
    expect(api.setSchedulePosition).toHaveBeenCalledWith(4, 2, 'driver', 1);
    expect(chip('Driver, slot 2', 'Tom').getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[aria-label="Slot 2"]')?.className).toContain('bg-brand-500/10');
  });

  it('clears a position by tapping the name set on it', async () => {
    await mount(detail({ positions: [{ slotNo: 1, role: 'spotter', userId: 2 }] }));
    expect(chip('Spotter, slot 1', 'Ben').getAttribute('aria-pressed')).toBe('true');
    await act(async () => chip('Spotter, slot 1', 'Ben').click());
    expect(api.setSchedulePosition).toHaveBeenCalledWith(4, 1, 'spotter', null);
  });

  it('says who a tap replaced', async () => {
    api.setSchedulePosition = vi.fn().mockResolvedValue({
      positions: [{ slotNo: 1, role: 'driver', userId: 1 }],
      replaced: 2,
    });
    await mount(detail({ positions: [{ slotNo: 1, role: 'driver', userId: 2 }] }));
    await act(async () => chip('Driver, slot 1', 'Tom').click());
    await settle();
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'You replaced Ben as driver on slot 1.',
    );
    await act(async () => button('OK').click());
    expect(host.querySelector('[role="status"]')).toBe(null);
  });

  it('filters to open slots and to the caller’s own', async () => {
    await mount(
      detail({
        positions: [
          { slotNo: 1, role: 'driver', userId: 1 },
          { slotNo: 1, role: 'spotter', userId: 2 },
          { slotNo: 2, role: 'spotter', userId: 1 },
        ],
      }),
    );
    expect(slotNumbers()).toEqual(['Slot 1', 'Slot 2', 'Slot 3']);
    await act(async () => button('Open').click());
    expect(slotNumbers()).toEqual(['Slot 2', 'Slot 3']);
    await act(async () => button('Mine').click());
    expect(slotNumbers()).toEqual(['Slot 1', 'Slot 2']);
  });

  it('marks where a turn starts', async () => {
    await mount(
      detail({
        positions: [
          { slotNo: 1, role: 'driver', userId: 1 },
          { slotNo: 2, role: 'driver', userId: 1 },
          { slotNo: 3, role: 'driver', userId: 2 },
        ],
      }),
    );
    const starts = [...host.querySelectorAll('li[data-turn-start]')].map((li) =>
      li.getAttribute('aria-label'),
    );
    expect(starts).toEqual(['Slot 3']);
  });

  it('marks a hard conflict in red and a soft one in amber', async () => {
    await mount(
      detail({
        startsAt: '2027-01-23T12:00:00Z',
        members: [
          member({ userId: 1, name: 'Tom', colour: '#60a5fa', owner: true }),
          member({
            userId: 2,
            name: 'Ben',
            colour: '#fb923c',
            availability: {
              '2027-01-23T12:00:00.000Z': 'hard',
              '2027-01-23T14:00:00.000Z': 'soft',
            },
          }),
        ],
        positions: [
          { slotNo: 1, role: 'driver', userId: 2 },
          { slotNo: 2, role: 'spotter', userId: 2 },
        ],
      }),
    );
    const slot = (n: number) => host.querySelector(`[aria-label="Slot ${n}"]`)!;
    expect(slot(1).querySelector('.text-danger-500')?.textContent).toBe(
      'Ben can’t make this slot.',
    );
    expect(slot(2).querySelector('.text-warning-500')?.textContent).toBe(
      'Ben would rather not spot this slot.',
    );
  });

  it('shows names without chips to a member who cannot sign up', async () => {
    await mount(
      detail({
        can: { ...MEMBER_CAN, setPosition: false },
        positions: [{ slotNo: 1, role: 'driver', userId: 2 }],
      }),
    );
    expect(host.querySelector('[aria-label="Driver, slot 1"]')).toBe(null);
    expect(host.querySelector('[aria-label="Slot 1"]')?.textContent).toContain('Driver Ben');
  });

  it('updates the totals, warnings and progress as names go in', async () => {
    api.setSchedulePosition = vi.fn().mockReturnValue(new Promise(() => {}));
    await mount(detail({ maxStintsInRow: 1 }));
    expect(host.textContent).toContain('The plan breaks no rule.');
    await act(async () => chip('Driver, slot 1', 'Ben').click());
    await act(async () => chip('Driver, slot 2', 'Ben').click());
    await rerender();
    const warning = host.querySelector('[aria-label="Warnings"] li')!;
    expect(warning.querySelector('a')?.getAttribute('href')).toBe('#rule-maxStintsInRow');
    expect(warning.textContent).toContain(
      'Ben drives 2 stints in a row (slots 1–2); the limit is 1.',
    );
    const ben = [...host.querySelectorAll('table[aria-label="Team"] tbody tr')][1];
    expect([...ben.querySelectorAll('td')].slice(1).map((td) => td.textContent)).toEqual([
      '2',
      '0',
      'Partly',
    ]);
    // 360 minutes at 105.3 s is 205.1 laps; 205.1 / 2 × 0.25 = 25.6, so 26.
    expect(host.textContent).toContain('You: 0 laps · fair share 26 each');
  });
});
