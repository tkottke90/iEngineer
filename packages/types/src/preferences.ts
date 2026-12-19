// A user's preferences, kept on their account so every browser they sign in to gets the same ones
// (Docs/Specs/preferences.md §1). The server stores only the keys a user changed; readers resolve them against the
// defaults here, so a new preference is an edit to this file and the server's patch schema, never a migration.

export interface Preferences {
  streaming: {
    /** Off hides Stream Control from the menus and Race Control's camera drawer. */
    enabled: boolean;
    /** The stream the video players show, unless a browser has its own. */
    url: string | null;
  };
}

/** A change to the preferences: any of their keys, nested as above; null resets a key to its default. */
export type PreferencesPatch = {
  [G in keyof Preferences]?: { [K in keyof Preferences[G]]?: Preferences[G][K] | null };
};

export const DEFAULT_PREFERENCES: Preferences = {
  streaming: { enabled: true, url: null },
};

export const MAX_STREAM_URL = 2048;

/** Only http and https, at most MAX_STREAM_URL characters: the URL becomes a player's source. */
export function isStreamUrl(text: string): boolean {
  if (text.length > MAX_STREAM_URL) return false;
  try {
    const { protocol } = new URL(text.trim());
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Stored preferences read against the defaults, key by key: an unknown key is dropped and an invalid value takes its
 * default, so a bad row never breaks sign-in.
 */
export function resolvePreferences(stored: unknown): Preferences {
  const streaming = isRecord(stored) && isRecord(stored.streaming) ? stored.streaming : {};
  const { enabled, url } = streaming;
  return {
    streaming: {
      enabled: typeof enabled === 'boolean' ? enabled : DEFAULT_PREFERENCES.streaming.enabled,
      url: typeof url === 'string' && isStreamUrl(url) ? url : DEFAULT_PREFERENCES.streaming.url,
    },
  };
}
