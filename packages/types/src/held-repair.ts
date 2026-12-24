/**
 * The repair time the game last reported, kept for when it stops reporting it (the driver left the car), and
 * what is left of it now (Docs/Specs/hold-repair-time.md). The game keeps counting while nobody sends it: the
 * required repair at 1.0 per second, then the optional one, which sits at its value until the required repair is done.
 */

/** What the server holds: the values as last seen, and when (the server's clock, ms). */
export interface HeldRepair {
  leftS: number;
  optLeftS: number;
  seenAt: number;
}

/** What the feed carries: the estimate now, and the values as last seen. */
export interface HeldRepairView {
  /** Required repair left now, an estimate (s). */
  leftS: number;
  /** Optional repair left now, an estimate (s). */
  optLeftS: number;
  /** The values as the game last reported them, and when (ms). */
  seenLeftS: number;
  seenOptLeftS: number;
  seenAt: number;
}

/** The repair time left `now`, counted down from what was seen. Never below 0. */
export function heldRepairAt(
  held: HeldRepair,
  now: number,
): Pick<HeldRepairView, 'leftS' | 'optLeftS'> {
  const elapsed = Math.max(0, (now - held.seenAt) / 1000);
  return {
    leftS: Math.max(0, held.leftS - elapsed),
    optLeftS: Math.max(0, held.optLeftS - Math.max(0, elapsed - held.leftS)),
  };
}

/** The feed's view of a held repair at `now`. */
export function heldRepairView(held: HeldRepair, now: number): HeldRepairView {
  return {
    ...heldRepairAt(held, now),
    seenLeftS: held.leftS,
    seenOptLeftS: held.optLeftS,
    seenAt: held.seenAt,
  };
}
