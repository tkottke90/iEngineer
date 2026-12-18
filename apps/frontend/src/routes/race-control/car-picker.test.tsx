import type { CarState, LiveScope, RaceState } from '@iracing-engineer/types';
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CarPicker } from './car-picker';

const car = (carIdx: number, position: number, driverName: string) =>
  ({ carIdx, position, carNumber: String(carIdx * 10), driverName }) as CarState;

const RACE = {
  session: { playerCarIdx: 3 },
  field: { 5: car(5, 1, 'Hansen'), 3: car(3, 2, 'Doe'), 8: car(8, 0, 'Kato') },
  hero: null,
  signals: {},
} as unknown as RaceState;

const ADMIN: LiveScope = { sessionKey: '77:0', carIdx: 3, isAdmin: true };

describe('CarPicker', () => {
  const host = document.createElement('div');
  afterEach(() => act(() => render(null, host)));

  function mount(scope: LiveScope | null, onSelect = vi.fn(), race: RaceState | null = RACE) {
    render(<CarPicker race={signal(race)} scope={signal(scope)} onSelect={onSelect} />, host);
    return onSelect;
  }

  const options = () => [...host.querySelectorAll('option')].map((o) => o.textContent);

  it('lists the field by position for an admin, unplaced cars last', () => {
    mount(ADMIN);
    expect(options()).toEqual(['#50 Hansen', '#30 Doe · full telemetry', '#80 Kato']);
  });

  it('selects the car the admin views', () => {
    mount({ ...ADMIN, carIdx: 5 });
    expect(host.querySelector('select')!.value).toBe('5');
  });

  it('sends the picked car', () => {
    const onSelect = mount(ADMIN);
    const select = host.querySelector('select')!;

    act(() => {
      select.value = '8';
      select.dispatchEvent(new Event('change'));
    });

    expect(onSelect).toHaveBeenCalledWith(8);
  });

  it('shows nothing to a member', () => {
    mount({ ...ADMIN, isAdmin: false });
    expect(host.querySelector('select')).toBeNull();
  });

  it('shows nothing while parked', () => {
    mount(null);
    expect(host.querySelector('select')).toBeNull();
  });

  it('shows nothing before the race state arrives', () => {
    mount(ADMIN, vi.fn(), null);
    expect(host.querySelector('select')).toBeNull();
  });
});
