import { isStreamUrl, MAX_STREAM_URL } from '@iracing-engineer/types';
import { z } from 'zod';
import { drivingFields } from './schedule-signup.utils.js';

/**
 * A change to the user's preferences (Docs/Specs/preferences.md §1): any of the keys in
 * `packages/types/src/preferences.ts`, nested as there. Unknown keys are refused; `null` resets a key to its default.
 */
export const PreferencesPatchSchema = z
  .object({
    streaming: z
      .object({
        enabled: z.boolean().nullable(),
        url: z
          .string()
          .trim()
          .max(MAX_STREAM_URL)
          .refine(isStreamUrl, 'Must be an http or https URL')
          .nullable(),
      })
      .partial()
      .strict(),
    // The saved driving preferences (PF6), copied into each schedule on joining it.
    driving: z
      .object({
        preferredHours: drivingFields.preferredHours.nullable(),
        timeZone: drivingFields.timeZone,
        targetStints: drivingFields.targetStints,
      })
      .partial()
      .strict(),
  })
  .partial()
  .strict();

export type PreferencesPatch = z.infer<typeof PreferencesPatchSchema>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The stored preferences with a patch applied: nested objects merge, `null` deletes the key (so the default applies)
 * and an emptied group is dropped. Only what the user changed is ever stored.
 */
export function mergePreferences(
  stored: unknown,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = isRecord(stored) ? { ...stored } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) delete next[key];
    else if (isRecord(value)) {
      const merged = mergePreferences(next[key], value);
      if (Object.keys(merged).length === 0) delete next[key];
      else next[key] = merged;
    } else next[key] = value;
  }
  return next;
}
