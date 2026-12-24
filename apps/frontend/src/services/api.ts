import { rememberPath } from './return-path';

export const LOGIN_URL = '/api/v1/auth/login';

/** Sends the browser to sign in, remembering this page to come back to. Every automatic redirect goes through here. */
export function toLogin(): void {
  rememberPath(window.location.pathname + window.location.search);
  window.location.assign(LOGIN_URL);
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The server's error code (`details.code` in its error body), when it sent one. */
    readonly code: string | null = null,
    /** The server's message (`message` in its error body), worded for the user, when it sent one. */
    readonly serverMessage: string | null = null,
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

/** The caller is signed in but not bound to the live session (Docs/Specs/session-bindings.md §5). */
export class NotBoundError extends ApiError {
  constructor() {
    super(404, 'No live session for you');
    this.name = 'NotBoundError';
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
  toLogin,
};

/** The server's login callback sends a failed sign-in back with `?login=failed`; redirecting again would loop. */
export function loginFailed(search: string): boolean {
  return new URLSearchParams(search).get('login') === 'failed';
}

/**
 * GETs JSON from the server's API with the session cookie. A 401 sends the browser to sign in (the session expired, or
 * dev served the page without the server's gate), unless sign-in just failed; either way it throws UnauthorizedError.
 */
export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  deps: ApiDeps = browser,
): Promise<T> {
  const response = await deps.fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: { Accept: 'application/json', ...init.headers },
  });

  if (response.status === 401) {
    if (!loginFailed(deps.search())) deps.toLogin();
    throw new UnauthorizedError();
  }
  if (!response.ok) {
    const body = await errorBody(response);
    throw new ApiError(
      response.status,
      `${path} answered ${response.status}`,
      body.code,
      body.message,
    );
  }
  // No content (a DELETE): there is no body to parse.
  if (response.status === 204) return undefined as T;

  return (await response.json()) as T;
}

/** POSTs a multipart form (file uploads). The browser sets the multipart Content-Type with its boundary. */
export function apiUpload<T>(path: string, form: FormData, deps: ApiDeps = browser): Promise<T> {
  return apiFetch<T>(path, { method: 'POST', body: form }, deps);
}

/** Sends `body` as JSON with `method` (POST, PUT, PATCH, DELETE), as `apiFetch` does for a GET. */
export function apiSend<T>(
  method: string,
  path: string,
  body?: unknown,
  deps: ApiDeps = browser,
): Promise<T> {
  return apiFetch<T>(
    path,
    {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    deps,
  );
}

/** `details.code` and `message` from the server's error body (`{ message, details: { code } }`), each null when absent. */
async function errorBody(
  response: Response,
): Promise<{ code: string | null; message: string | null }> {
  const body = (await response.json().catch(() => null)) as {
    message?: unknown;
    details?: { code?: unknown };
  } | null;
  const code = body?.details?.code;
  const message = body?.message;
  return {
    code: typeof code === 'string' ? code : null,
    message: typeof message === 'string' ? message : null,
  };
}
