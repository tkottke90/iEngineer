import type { FuelSettings, FuelSettingsDTO } from '@iracing-engineer/types';
import { batch, signal, type ReadonlySignal } from '@preact/signals';
import { useMemo } from 'preact/hooks';
import { ApiError, apiFetch } from './api';

const PATH = '/api/v1/fuel-settings/current';

type Fetcher = <T>(path: string, init?: RequestInit) => Promise<T>;

/** The current session's car, track and fuel setting (Docs/Specs/pit-plan-fuel-estimate.md). */
export function fetchFuelSettings(fetcher: Fetcher = apiFetch): Promise<FuelSettingsDTO> {
  return fetcher<FuelSettingsDTO>(PATH);
}

/** Replaces the current session's fuel setting. */
export function saveFuelSettings(
  values: FuelSettings,
  fetcher: Fetcher = apiFetch,
): Promise<FuelSettingsDTO> {
  return fetcher<FuelSettingsDTO>(PATH, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(values),
  });
}

/** What a failed read or save means to the user. */
export function settingsError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409) return 'No session: fuel settings are kept per car and track';
    if (error.status === 400) return 'A value is not valid: litres above 0, at most the tank';
    if (error.status === 503 && error.code === 'schema_outdated')
      return 'The database needs a migration; restart the server';
    if (error.status === 503) return 'The database is unavailable; try again';
  }
  return "Couldn't reach the server";
}

export interface FuelSettingsState {
  /** The saved setting for the current car and track; null until read, or when no session is running. */
  settings: ReadonlySignal<FuelSettingsDTO | null>;
  saving: ReadonlySignal<boolean>;
  error: ReadonlySignal<string | null>;
  reload(): Promise<void>;
  /** Saves and returns whether it worked; never throws. */
  save(values: FuelSettings): Promise<boolean>;
}

export function createFuelSettings(fetcher: Fetcher = apiFetch): FuelSettingsState {
  const settings = signal<FuelSettingsDTO | null>(null);
  const saving = signal(false);
  const error = signal<string | null>(null);
  return {
    settings,
    saving,
    error,
    async reload() {
      try {
        const next = await fetchFuelSettings(fetcher);
        batch(() => {
          settings.value = next;
          error.value = null;
        });
      } catch (err) {
        batch(() => {
          settings.value = null;
          error.value = settingsError(err);
        });
      }
    },
    async save(values) {
      saving.value = true;
      try {
        const next = await saveFuelSettings(values, fetcher);
        batch(() => {
          settings.value = next;
          error.value = null;
          saving.value = false;
        });
        return true;
      } catch (err) {
        batch(() => {
          error.value = settingsError(err);
          saving.value = false;
        });
        return false;
      }
    },
  };
}

/** One settings state per component, for its lifetime. */
export function useFuelSettings(fetcher: Fetcher = apiFetch): FuelSettingsState {
  return useMemo(() => createFuelSettings(fetcher), [fetcher]);
}
