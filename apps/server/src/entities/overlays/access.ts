import type { Access } from '@iracing-engineer/types';
import type { Grants } from './store.js';

/** The signed-in user as access sees them: their id and their token's current OIDC groups. */
export interface Caller {
  id: number;
  groups: readonly string[];
}

/**
 * The caller's role on an overlay or style (Docs/Specs/overlay-ownership.md): the owner, a viewer by user or by one of
 * their groups, or null for no access. An unowned item gives null: the next sign-in claims it.
 */
export function accessOf(caller: Caller, grants: Grants): Access | null {
  if (grants.ownerId !== null && grants.ownerId === caller.id) return 'owner';
  if (grants.viewers.users.some((u) => u.id === caller.id)) return 'viewer';
  if (grants.viewers.groups.some((g) => caller.groups.includes(g))) return 'viewer';
  return null;
}
