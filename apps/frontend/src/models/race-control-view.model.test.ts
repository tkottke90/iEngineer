import type { CarState, RaceState } from '@iracing-engineer/types';
import { effect } from '@preact/signals';
import { describe, expect, it, vi } from 'vitest';
import { isUserInCar, RaceControlView } from './race-control-view.model';

function race(cars: Array<Partial<CarState>>): RaceState {
  const field = Object.fromEntries(
    cars.map((c, i) => [i, { carIdx: i, driverId: null, trackSurface: 3, ...c }]),
  );
  return { field } as unknown as RaceState;
}

describe('isUserInCar', () => {
  it('is true when a car in the world is driven by the user', () => {
    expect(isUserInCar(race([{ driverId: '111' }, { driverId: '222' }]), '222')).toBe(true);
  });

  it('counts the pit stall as in the car', () => {
    expect(isUserInCar(race([{ driverId: '222', trackSurface: 1 }]), '222')).toBe(true);
  });

  it('is false when the car is not in the world', () => {
    expect(isUserInCar(race([{ driverId: '222', trackSurface: -1 }]), '222')).toBe(false);
  });

  it('is false when no car is driven by the user', () => {
    expect(isUserInCar(race([{ driverId: '111' }]), '222')).toBe(false);
  });

  it('is false without an iRacing id or race state', () => {
    expect(isUserInCar(race([{ driverId: '222' }]), null)).toBe(false);
    expect(isUserInCar(null, '222')).toBe(false);
  });
});

describe('RaceControlView', () => {
  it('starts on the given view with Auto as given', () => {
    const view = new RaceControlView('spotter', true);
    expect([view.view.value, view.auto.value]).toEqual(['spotter', true]);
  });

  describe('with Auto on', () => {
    it('switches to Driver the first time the user is known to be in the car', () => {
      const view = new RaceControlView('spotter', true);
      view.observe(true);
      expect(view.view.value).toBe('driver');
    });

    it('switches to Spotter the first time the user is known to be out of the car', () => {
      const view = new RaceControlView('driver', true);
      view.observe(false);
      expect(view.view.value).toBe('spotter');
    });

    it('switches when the user gets in and when they get out', () => {
      const view = new RaceControlView('spotter', true);
      view.observe(false);
      view.observe(true);
      expect(view.view.value).toBe('driver');
      view.observe(false);
      expect(view.view.value).toBe('spotter');
    });

    it('keeps a view picked by hand while the in-car state does not change', () => {
      const view = new RaceControlView('spotter', true);
      view.observe(true);
      view.choose('spotter');
      view.observe(true);
      view.observe(true);
      expect(view.view.value).toBe('spotter');
    });

    it('keeps the Schedule view until the in-car state next changes', () => {
      const view = new RaceControlView('spotter', true);
      view.observe(false);
      view.choose('schedule');
      view.observe(false);
      expect(view.view.value).toBe('schedule');
      view.observe(true);
      expect(view.view.value).toBe('driver');
    });

    it('overrides a view picked by hand when the in-car state next changes', () => {
      const view = new RaceControlView('spotter', true);
      view.observe(true);
      view.choose('spotter');
      view.observe(false);
      view.observe(true);
      expect(view.view.value).toBe('driver');
    });
  });

  describe('with Auto off', () => {
    it('ignores getting in and out of the car', () => {
      const view = new RaceControlView('spotter', false);
      view.observe(true);
      view.observe(false);
      view.observe(true);
      expect(view.view.value).toBe('spotter');
    });

    it('applies the current in-car state at once when Auto is turned on', () => {
      const view = new RaceControlView('spotter', false);
      view.observe(true);
      view.setAuto(true);
      expect(view.view.value).toBe('driver');
    });

    it('changes nothing when Auto is turned on before the in-car state is known', () => {
      const view = new RaceControlView('spotter', false);
      view.setAuto(true);
      expect(view.view.value).toBe('spotter');
    });
  });

  it('notifies readers of view and Auto changes, and not of repeats', () => {
    const view = new RaceControlView('driver', false);
    const reader = vi.fn();
    effect(() => reader(view.view.value, view.auto.value));
    reader.mockClear();

    view.choose('driver');
    view.choose('spotter');
    view.setAuto(true);
    view.setAuto(true);

    expect(reader).toHaveBeenCalledTimes(2);
  });

  it('switches view and Auto together when Auto applies the in-car state', () => {
    const view = new RaceControlView('spotter', false);
    view.observe(true);
    const reader = vi.fn();
    effect(() => reader(view.view.value, view.auto.value));
    reader.mockClear();

    view.setAuto(true);

    expect(reader).toHaveBeenCalledOnce();
    expect(reader).toHaveBeenCalledWith('driver', true);
  });
});
