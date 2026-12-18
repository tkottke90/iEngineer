import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import {
  createFuelSettings,
  fetchFuelSettings,
  saveFuelSettings,
  settingsError,
} from './fuel-settings.service';

const DTO = {
  carName: 'Dallara P217 LMP2',
  trackName: 'daytona 2011 road',
  fuelPerLap: 2.41,
  stopFill: null,
};

describe('fuel settings requests', () => {
  it('reads the current setting', async () => {
    const fetcher = vi.fn().mockResolvedValue(DTO);
    await expect(fetchFuelSettings(fetcher)).resolves.toEqual(DTO);
    expect(fetcher).toHaveBeenCalledWith('/api/v1/fuel-settings/current');
  });

  it('saves as a JSON PUT', async () => {
    const fetcher = vi.fn().mockResolvedValue(DTO);
    await saveFuelSettings({ fuelPerLap: 2.41, stopFill: null }, fetcher);
    expect(fetcher).toHaveBeenCalledWith('/api/v1/fuel-settings/current', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fuelPerLap: 2.41, stopFill: null }),
    });
  });
});

describe('settingsError', () => {
  it.each([
    [409, 'No session: fuel settings are kept per car and track'],
    [400, 'A value is not valid: litres above 0, at most the tank'],
    [503, 'The database is unavailable; try again'],
    [500, "Couldn't reach the server"],
  ])('words a %i', (status, text) => {
    expect(settingsError(new ApiError(status, 'x'))).toBe(text);
  });

  it('words a 503 for a database that needs a migration', () => {
    expect(settingsError(new ApiError(503, 'x', 'schema_outdated'))).toBe(
      'The database needs a migration; restart the server',
    );
  });

  it('words a 503 with another code as unavailable', () => {
    expect(settingsError(new ApiError(503, 'x', 'unavailable'))).toBe(
      'The database is unavailable; try again',
    );
  });

  it('words a network failure', () => {
    expect(settingsError(new TypeError('Failed to fetch'))).toBe("Couldn't reach the server");
  });
});

describe('createFuelSettings', () => {
  it('holds the setting it reads', async () => {
    const state = createFuelSettings(vi.fn().mockResolvedValue(DTO));
    await state.reload();
    expect(state.settings.value).toEqual(DTO);
    expect(state.error.value).toBeNull();
  });

  it('holds no setting and the reason when the read fails', async () => {
    const state = createFuelSettings(vi.fn().mockRejectedValue(new ApiError(409, 'x')));
    await state.reload();
    expect(state.settings.value).toBeNull();
    expect(state.error.value).toBe('No session: fuel settings are kept per car and track');
  });

  it('is saving while the save is in flight, and holds the saved setting after', async () => {
    let answer!: (v: unknown) => void;
    const state = createFuelSettings(vi.fn().mockReturnValue(new Promise((r) => (answer = r))));
    const saving = state.save({ fuelPerLap: 2.5, stopFill: 50 });
    expect(state.saving.value).toBe(true);
    answer({ ...DTO, fuelPerLap: 2.5, stopFill: 50 });
    await expect(saving).resolves.toBe(true);
    expect(state.saving.value).toBe(false);
    expect(state.settings.value).toEqual({ ...DTO, fuelPerLap: 2.5, stopFill: 50 });
  });

  it('keeps the setting and gives the reason when the save fails', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(DTO)
      .mockRejectedValueOnce(new ApiError(503, 'x'));
    const state = createFuelSettings(fetcher);
    await state.reload();
    await expect(state.save({ fuelPerLap: 9, stopFill: null })).resolves.toBe(false);
    expect(state.settings.value).toEqual(DTO);
    expect(state.error.value).toBe('The database is unavailable; try again');
    expect(state.saving.value).toBe(false);
  });
});
