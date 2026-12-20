// The session link's rules (Docs/Specs/schedule-session-link.md §1), pure so the service, the DTO and the binder agree.

/** How long before the race an armed link starts accepting the owner's session: practice and qualifying come first. */
export const LINK_WINDOW_BEFORE_MS = 6 * 3_600_000;

/** The window the owner's next session must start in, or null without a start time and duration. */
export function linkWindow(row: {
  startsAt: Date | null;
  durationMin: number | null;
}): { from: Date; to: Date } | null {
  if (row.startsAt === null || row.durationMin === null) return null;
  const start = row.startsAt.getTime();
  return {
    from: new Date(start - LINK_WINDOW_BEFORE_MS),
    to: new Date(start + row.durationMin * 60_000),
  };
}

/** Whether a session starting at `at` binds an armed link. */
export function inLinkWindow(
  row: { startsAt: Date | null; durationMin: number | null },
  at: number,
): boolean {
  const window = linkWindow(row);
  return window !== null && at >= window.from.getTime() && at < window.to.getTime();
}

/** A session key's base (`<base>:<SessionNum>`): what a link points at. */
export function baseOfKey(sessionKey: string): string {
  const cut = sessionKey.lastIndexOf(':');
  return cut < 0 ? sessionKey : sessionKey.slice(0, cut);
}
