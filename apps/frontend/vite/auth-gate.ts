import type { IncomingMessage } from 'node:http';
import type { Plugin } from 'vite';

const LOGIN_PATH = '/api/v1/auth/login';
const ME_PATH = '/api/v1/auth/me';

/**
 * A page load, as opposed to an API call, a module or an asset Vite serves itself. Only page loads are gated. Overlays
 * (`/o/…`) are not app pages: the server serves them to OBS without a session, behind the key in their URL
 * (Docs/Specs/overlay-public-urls.md).
 */
export function isPageRequest(req: Pick<IncomingMessage, 'method' | 'url' | 'headers'>): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  if (!req.headers.accept?.includes('text/html')) return false;
  const { pathname } = new URL(req.url ?? '/', 'http://dev');
  if (/^\/(api|src|node_modules|o)(\/|$)/.test(pathname) || pathname.startsWith('/@')) return false;
  return !/\.[a-z0-9]+$/i.test(pathname);
}

/** The server's login callback sends a failed sign-in back with `?login=failed`; redirecting again would loop. */
function loginFailed(url: string | undefined): boolean {
  return new URL(url ?? '/', 'http://dev').searchParams.get('login') === 'failed';
}

export interface SessionCheck {
  /** null when the server cannot say: it is down, or auth is not configured. */
  signedIn: boolean | null;
  /** The server refreshes an expired access token while answering; the browser must get the new cookies. */
  setCookies: string[];
}

export async function checkSession(
  apiTarget: string,
  cookie: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<SessionCheck> {
  try {
    const response = await fetchImpl(new URL(ME_PATH, apiTarget), {
      headers: cookie ? { cookie } : {},
      redirect: 'manual',
    });
    const setCookies = response.headers.getSetCookie();
    if (response.status === 401) return { signedIn: false, setCookies };
    return { signedIn: response.ok ? true : null, setCookies };
  } catch {
    return { signedIn: null, setCookies: [] };
  }
}

/**
 * Dev only: stands in for the server's page gate, which never sees pages Vite serves. A page load without a valid
 * session cookie is redirected to sign in. When the server cannot say, the page is served and the app's API calls
 * handle it.
 */
export function authGate(apiTarget: string): Plugin {
  return {
    name: 'iengineer:dev-auth-gate',
    apply: 'serve',
    configureServer(server) {
      let warned = false;

      server.middlewares.use(async (req, res, next) => {
        if (!isPageRequest(req) || loginFailed(req.url)) return next();

        const check = await checkSession(apiTarget, req.headers.cookie);
        if (check.setCookies.length > 0) res.setHeader('Set-Cookie', check.setCookies);

        if (check.signedIn === false) {
          res.statusCode = 302;
          res.setHeader('Location', LOGIN_PATH);
          res.end();
          return;
        }
        if (check.signedIn === null && !warned) {
          warned = true;
          server.config.logger.warn(
            `[auth-gate] ${apiTarget}${ME_PATH} gave no answer; serving pages ungated`,
            {
              timestamp: true,
            },
          );
        }
        next();
      });
    },
  };
}
