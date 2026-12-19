import { stub, type SinonStub } from 'sinon';
import { AuthConfigSchema } from '../../src/types/config.js';

// The parts of `req.app` that session access reads (src/entities/session-access.ts), for route tests.

/** A signed-in user with no admin group. */
export const JANE = { id: 7, displayName: 'Jane Doe', groups: [] as string[] };
/** A member of the admin group, `admins`. */
export const ADMIN = { id: 1, displayName: 'Admin', groups: ['admins'] };

/** Config with `auth.adminGroup: admins`, and bindings answered by `carsFor` (default: car 3 in every session). */
export function accessApp(carsFor: SinonStub = stub().resolves([3])) {
  return {
    config: {
      getSection: () =>
        AuthConfigSchema.parse({
          callbackUrl: 'http://localhost:3000/api/v1/auth/code',
          adminGroup: 'admins',
        }),
    },
    dao: { userSessions: { carsFor } },
  };
}
