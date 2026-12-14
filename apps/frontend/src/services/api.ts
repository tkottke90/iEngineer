export const LOGIN_URL = '/api/v1/auth/login';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The session is missing or expired. */
export class UnauthorizedError extends ApiError {
  constructor() {
    super(401, 'Sign in required');
    this.name = 'UnauthorizedError';
  }
}

export interface ApiDeps {
  fetch: typeof fetch;
  /** The current page's query string. */
  search: () => string;
  toLogin: () => void;
}

const browser: ApiDeps = {
  fetch: (...args) => globalThis.fetch(...args),
  search: () => window.location.search,
  toLogin: () => window.location.assign(LOGIN_URL),
};

/** The server's login callback sends a failed sign-in back with `?login=failed`; redirecting again would loop. */
export function loginFailed(search: string): boolean {
  return new URLSearchParams(search).get('login') === 'failed';
}

/**
 * GETs JSON from the server's API with the session cookie. A 401 sends the browser to sign in (the session expired, or
 * dev served the page without the server's gate), unless sign-in just failed; either way it throws UnauthorizedError.
 */
export async function apiFetch<T>(path: string, init: RequestInit = {}, deps: ApiDeps = browser): Promise<T> {
  const response = await deps.fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: { Accept: 'application/json', ...init.headers },
  });

  if (response.status === 401) {
    if (!loginFailed(deps.search())) deps.toLogin();
    throw new UnauthorizedError();
  }
  if (!response.ok) throw new ApiError(response.status, `${path} answered ${response.status}`);

  return (await response.json()) as T;
}
