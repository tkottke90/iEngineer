import type { SessionEvent } from '@iracing-engineer/types';

/**
 * The compound name for a `CarIdxTireCompound` index, from the session event's `tire_compounds`
 * (DriverInfo.DriverTires). Null when the index is unknown or negative, the list is absent (an older client), or the
 * index is not in it: unknown is null, never a made-up name.
 */
export function compoundName(
  index: number | null | undefined,
  info: SessionEvent | null,
): string | null {
  if (index === null || index === undefined || index < 0) return null;
  return info?.tire_compounds?.find((c) => c.index === index)?.name ?? null;
}
