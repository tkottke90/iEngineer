/** What every page asks for, as a signed-in user. Names are invented. */
export const APP_SHELL: Record<string, unknown> = {
  '/api/v1/auth/me': {
    id: 1,
    sub: 'docs-user',
    displayName: 'Jordan Hayes',
    email: 'jordan@example.com',
    iracingId: '100001',
    iracingName: 'Jordan Hayes',
    preferences: {},
  },
  '/api/v1/app': { publicUrl: 'https://iengineer.example.com' },
};
