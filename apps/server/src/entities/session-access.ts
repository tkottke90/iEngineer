import type { ConfigManager } from '@tkottke90/config-manager';
import type { Request } from 'express';
import { adminGroupOf } from '../config.js';
import { HTTPError } from '../errors/http.js';

// Who may see which session, and which cars' data in it (Docs/Specs/session-bindings.md §4).

/** The parts of a signed-in user access depends on. */
export interface Viewer {
  id: number;
  groups: readonly string[];
}

/** The caller's cars in a session: their own, or every car for an admin. */
export type CarAccess = ReadonlySet<number> | 'all';

export interface SessionAccess {
  visible: boolean;
  cars: CarAccess;
}

/** Whose sessions a list shows: one user's bound sessions, or every session. */
export type SessionViewer = { userId: number } | 'all';

export interface SessionAccessDeps {
  config: Pick<ConfigManager, 'getSection'>;
  /** The user's bound cars in the session, or null when unbound (`UserSessionsDao.carsFor`). */
  carsFor: (userId: number, sessionKey: string) => Promise<number[] | null>;
  /**
   * The user's live session and car from its membership, or null; counts before their binding row is written
   * (`SessionMembership.liveViewOf`).
   */
  liveViewOf?: (userId: number) => Promise<{ sessionKey: string; carIdx: number | null } | null>;
}

/** A session the caller may not see answers as one that does not exist, so access never reveals it exists. */
export class SessionNotFound extends HTTPError {
  constructor() {
    super('Session not found', 404);
    this.name = 'SessionNotFound';
  }
}

export function isAdmin(user: Viewer, config: Pick<ConfigManager, 'getSection'>): boolean {
  const group = adminGroupOf(config);
  return group !== null && user.groups.includes(group);
}

export function viewerOf(user: Viewer, config: Pick<ConfigManager, 'getSection'>): SessionViewer {
  return isAdmin(user, config) ? 'all' : { userId: user.id };
}

/** Whether the user may see the session, and which of its cars' data. */
export async function sessionAccess(
  user: Viewer,
  sessionKey: string,
  deps: SessionAccessDeps,
): Promise<SessionAccess> {
  if (isAdmin(user, deps.config)) return { visible: true, cars: 'all' };

  const cars = new Set<number>();
  let visible = false;
  const bound = await deps.carsFor(user.id, sessionKey);
  if (bound) {
    visible = true;
    for (const car of bound) cars.add(car);
  }
  const live = deps.liveViewOf ? await deps.liveViewOf(user.id).catch(() => null) : null;
  if (live?.sessionKey === sessionKey) {
    visible = true;
    if (live.carIdx !== null) cars.add(live.carIdx);
  }
  return { visible, cars };
}

/** `sessionAccess` with the request's app: its config, bindings and live membership. */
export function accessDepsOf(req: Request): SessionAccessDeps {
  const app = req.app;
  return {
    config: app.config,
    carsFor: (userId, key) => app.dao.userSessions.carsFor(userId, key),
    liveViewOf: app.sessionMembership
      ? (userId) => app.sessionMembership.liveViewOf(userId)
      : undefined,
  };
}

/** The caller's access to the session, or SessionNotFound when they may not see it. */
export async function requireSession(req: Request, sessionKey: string): Promise<SessionAccess> {
  const access = await sessionAccess(req.user as Viewer, sessionKey, accessDepsOf(req));
  if (!access.visible) throw new SessionNotFound();
  return access;
}

/** The car list a query takes: every car, or the caller's. */
export function carList(cars: CarAccess): number[] | 'all' {
  return cars === 'all' ? 'all' : [...cars];
}

/**
 * The caller's car in a session: the one they are bound to, else the one their live membership shows; null when they
 * have none there.
 */
export async function callerCar(req: Request, sessionKey: string): Promise<number | null> {
  const user = req.user as Viewer;
  const bound = await req.app.dao.userSessions.carsFor(user.id, sessionKey).catch(() => null);
  if (bound && bound.length > 0) return bound[0];
  const live = await req.app.sessionMembership.liveViewOf(user.id).catch(() => null);
  return live?.sessionKey === sessionKey ? live.carIdx : null;
}
