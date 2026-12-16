import type { Owner, Ownership } from '@iracing-engineer/types';

/** The signed-in user in tests: the owner of everything unless a test says otherwise. */
export const ME: Owner = { id: 1, displayName: 'Me' };
/** Another user, who shares items with ME. */
export const THEM: Owner = { id: 2, displayName: 'Ana' };

/** An item ME owns, unshared. */
export const OWNED: Ownership = { owner: ME, access: 'owner', viewers: { users: [], groups: [] } };
/** An item THEM owns and shares with ME. */
export const SHARED: Ownership = { owner: THEM, access: 'viewer' };
/** A style option ME owns. */
export const MY_STYLE = { owner: ME, access: 'owner' } as const;
