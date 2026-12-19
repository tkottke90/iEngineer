import type { SessionEvent } from '@iracing-engineer/types';

/**
 * Derives the stable session key (Docs/Specs/contracts/redis-streams.md
 * "Session identity") from session events and the live SessionNum:
 *
 *   key  = `${base}:${sessionNum}`
 *   base = sub_session_id > 0 ? sub_session_id
 *        : session_id > 0     ? `s${session_id}`
 *        : `local-<clientId>-<ts of the first active event since the last end>`
 *
 * A session context's tracker has its base fixed by the router (Docs/Specs/concurrent-sessions.md §1). Repeated
 * session events keep the key. A new base, a new SessionNum, an inactive event or a disconnect ends the session.
 */
export interface SessionTransition {
  ended: string | null;
  started: string | null;
}

const NONE: SessionTransition = { ended: null, started: null };

export class SessionTracker {
  private base: string | null = null;

  /** `fixedBase`: the context's session base; null derives it from each event (no router in front). */
  constructor(private readonly fixedBase: string | null = null) {}

  private sessionNum = 0;
  private key: string | null = null;

  get currentKey(): string | null {
    return this.key;
  }

  /** What a restarted hub needs to carry on this session; null between sessions. */
  identity(): { base: string; sessionNum: number; key: string } | null {
    return this.base && this.key
      ? { base: this.base, sessionNum: this.sessionNum, key: this.key }
      : null;
  }

  /** Resume a session the hub was in before it restarted. */
  restore(id: { base: string; sessionNum: number; key: string }): void {
    this.base = id.base;
    this.sessionNum = id.sessionNum;
    this.key = id.key;
  }

  onSessionEvent(event: SessionEvent): SessionTransition {
    if (!event.active) return this.end();

    const base = this.fixedBase ?? deriveBase(event, this.base);
    if (base === this.base && this.key) return NONE;

    const ended = this.key;
    this.base = base;
    this.key = `${base}:${this.sessionNum}`;
    return { ended, started: this.key };
  }

  /** Feed the live `SessionNum`. */
  onSessionNum(sessionNum: number | null): SessionTransition {
    if (sessionNum === null || sessionNum === this.sessionNum) return NONE;
    this.sessionNum = sessionNum;
    if (!this.base) return NONE;
    const ended = this.key;
    this.key = `${this.base}:${sessionNum}`;
    return { ended, started: this.key };
  }

  /** iRacing disconnected (connection event) — same as an inactive session. */
  onDisconnect(): SessionTransition {
    return this.end();
  }

  private end(): SessionTransition {
    const ended = this.key;
    this.base = null;
    this.key = null;
    this.sessionNum = 0;
    return ended ? { ended, started: null } : NONE;
  }
}

/**
 * The session base a client's active event belongs to. A real session's base is shared by every client in it; an
 * offline one is the client's own (`local-<clientId>-<ts>`), kept while the client stays in it (`currentBase`).
 */
export function sessionBaseOf(
  event: SessionEvent,
  clientId: string,
  currentBase: string | null = null,
): string {
  if (event.sub_session_id && event.sub_session_id > 0) return String(event.sub_session_id);
  if (event.session_id && event.session_id > 0) return `s${event.session_id}`;
  if (currentBase?.startsWith(`local-${clientId}-`)) return currentBase;
  return `local-${clientId}-${event.ts}`;
}

function deriveBase(event: SessionEvent, currentBase: string | null): string {
  if (event.sub_session_id && event.sub_session_id > 0) return String(event.sub_session_id);
  if (event.session_id && event.session_id > 0) return `s${event.session_id}`;
  // Offline/test session: keep the local base for the life of the session so
  // repeated session-info updates don't churn the key.
  if (currentBase?.startsWith('local-')) return currentBase;
  return `local-${event.ts}`;
}
