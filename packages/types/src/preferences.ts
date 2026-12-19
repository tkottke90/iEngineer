// A user's preferences, kept on their account so every browser they sign in to gets the same ones
// (Docs/Specs/preferences.md §1). The server stores only the keys a user changed; readers resolve them against the
// defaults here, so a new preference is an edit to this file and the server's patch schema, never a migration.

import { SCHEDULE_LIMITS } from './schedules.js';

export interface Preferences {
  streaming: {
    /** Off hides Stream Control from the menus and Race Control's camera drawer. */
    enabled: boolean;
    /** The stream the video players show, unless a browser has its own. */
    url: string | null;
  };
  /** The saved driving preferences, copied into each schedule on joining it (Docs/Specs/schedule-signup.md §1). */
  driving: DrivingPreferences;
}

/** How a member would like to drive (PF2). Preferred hours are local hours in `timeZone`; empty is no preference. */
export interface DrivingPreferences {
  /** Hours 0–23, no repeats, ascending. */
  preferredHours: number[];
  /** An IANA zone; needed once any hour is preferred. */
  timeZone: string | null;
  targetStints: number | null;
}

/** A change to the preferences: any of their keys, nested as above; null resets a key to its default. */
export type PreferencesPatch = {
  [G in keyof Preferences]?: { [K in keyof Preferences[G]]?: Preferences[G][K] | null };
};

export const DEFAULT_PREFERENCES: Preferences = {
  streaming: { enabled: true, url: null },
  driving: { preferredHours: [], timeZone: null, targetStints: null },
};

/** Whether the runtime knows `text` as an IANA time zone. */
export function isTimeZone(text: string): boolean {
  if (text.length === 0 || text.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: text });
    return true;
  } catch {
    return false;
  }
}

/** Whole hours 0–23, without repeats, ascending; anything else is dropped. */
export function cleanHours(hours: readonly unknown[]): number[] {
  const valid = hours.filter(
    (h): h is number => Number.isInteger(h) && (h as number) >= 0 && (h as number) <= 23,
  );
  return [...new Set(valid)].sort((a, b) => a - b);
}

/** Whether the driving preferences are the defaults, which join does not copy. */
export function isDefaultDriving(d: DrivingPreferences): boolean {
  return d.preferredHours.length === 0 && d.timeZone === null && d.targetStints === null;
}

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
  const driving = isRecord(stored) && isRecord(stored.driving) ? stored.driving : {};
  const { enabled, url } = streaming;
  const { preferredHours, timeZone, targetStints } = driving;
  return {
    streaming: {
      enabled: typeof enabled === 'boolean' ? enabled : DEFAULT_PREFERENCES.streaming.enabled,
      url: typeof url === 'string' && isStreamUrl(url) ? url : DEFAULT_PREFERENCES.streaming.url,
    },
    driving: {
      preferredHours: Array.isArray(preferredHours) ? cleanHours(preferredHours) : [],
      timeZone: typeof timeZone === 'string' && isTimeZone(timeZone) ? timeZone : null,
      targetStints:
        Number.isInteger(targetStints) &&
        (targetStints as number) >= SCHEDULE_LIMITS.targetStints.min &&
        (targetStints as number) <= SCHEDULE_LIMITS.targetStints.max
          ? (targetStints as number)
          : null,
    },
  };
}
