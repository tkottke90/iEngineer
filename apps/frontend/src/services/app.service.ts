import type { AppConfig } from '@iracing-engineer/types';
import { signal, type ReadonlySignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { apiFetch } from './api';

// App-wide settings from the server (Docs/Specs/overlay-public-url-origin.md).

export function fetchAppConfig(fetcher = apiFetch<AppConfig>): Promise<AppConfig> {
  return fetcher('/api/v1/app');
}

export interface AppConfigState {
  /** The public origin overlay URLs use; null until known, when unset, or when the server cannot be read. */
  publicUrl: ReadonlySignal<string | null>;
  /** Asks once; after a failure the next call asks again. */
  load(): void;
}

export function createAppConfigState(
  fetch: () => Promise<AppConfig> = fetchAppConfig,
): AppConfigState {
  const publicUrl = signal<string | null>(null);
  let asked = false;
  return {
    publicUrl,
    load() {
      if (asked) return;
      asked = true;
      fetch().then(
        (config) => {
          publicUrl.value = config.publicUrl;
        },
        () => {
          asked = false;
        },
      );
    },
  };
}

const appConfig = createAppConfigState();

/** The configured public origin for overlay URLs, shared by every caller; null means use the browser's address. */
export function usePublicUrl(): ReadonlySignal<string | null> {
  useEffect(() => appConfig.load(), []);
  return appConfig.publicUrl;
}
