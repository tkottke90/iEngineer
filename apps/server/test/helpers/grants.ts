import type { Grants } from '../../src/entities/overlays/store.js';

/** Grants for a test bundle: unowned and unshared unless given. */
export function grants(
  owner: { id: number; displayName: string; publicId?: string } | null = null,
  viewers: Partial<Grants['viewers']> = {},
): Grants {
  return {
    ownerId: owner?.id ?? null,
    ownerName: owner?.displayName ?? null,
    ownerPublicId: owner ? (owner.publicId ?? `${String(owner.id).padStart(16, '0')}`) : null,
    viewers: { users: viewers.users ?? [], groups: viewers.groups ?? [] },
  };
}
