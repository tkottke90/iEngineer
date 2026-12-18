import { Response, Router, Request, NextFunction, type RequestHandler } from 'express';
import passport from 'passport';
import {
  COOKIE_STRATEGY_NAME,
  endSession,
  isAuthConfigured,
  OIDC_STRATEGY_NAME,
} from '../entities/auth-strategies.js';
import type { UserDTO } from '../dto/users.dto.js';
import { appUrlOf, desktopAuthOf, loginFailedUrl } from '../config.js';

/** The request's user from the cookie strategy, or undefined; never fails the request. */
function identifyUser(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<UserDTO | undefined> {
  return new Promise((resolve) => {
    passport.authenticate(
      COOKIE_STRATEGY_NAME,
      { session: false },
      (err: unknown, user: UserDTO | false) => resolve(err || !user ? undefined : user),
    )(req, res, next);
  });
}

export interface LogoutDeps {
  isAuthConfigured: () => boolean;
  identifyUser: (req: Request, res: Response, next: NextFunction) => Promise<UserDTO | undefined>;
  endSession: (req: Request, res: Response) => Promise<string>;
}

/**
 * Ends the session, then closes every socket the user has open, so a subscription cannot outlive the session. The
 * user is identified before the session ends, while the cookies still say who it is.
 */
export function createLogoutHandler(
  deps: LogoutDeps = { isAuthConfigured, identifyUser, endSession },
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const user = deps.isAuthConfigured() ? await deps.identifyUser(req, res, next) : undefined;
    const target = await deps.endSession(req, res);

    if (user) {
      req.app.wss.disconnectUser(user.sub);
    } else {
      req.logger.debug('Logout without an identified user; no sockets closed');
    }

    res.redirect(target);
  };
}

export const AuthRouter = Router();

AuthRouter.get('/login', passport.authenticate(OIDC_STRATEGY_NAME, { session: false }));

AuthRouter.get('/logout', createLogoutHandler());

export interface SignInCallbackDeps {
  authenticate: (options: { session: false; failureRedirect: string }) => RequestHandler;
}

/**
 * The OIDC callback: finishes the sign-in, then sends the browser to the app (Docs/Specs/auth-redirects.md). The
 * redirects resolve against the app's address rather than the callback's, so a dev API at :3000 sends the browser
 * back to the Vite app.
 */
export function createSignInCallback(
  deps: SignInCallbackDeps = {
    authenticate: (options) => passport.authenticate(OIDC_STRATEGY_NAME, options),
  },
): [RequestHandler, RequestHandler] {
  return [
    (req, res, next) =>
      deps.authenticate({ session: false, failureRedirect: loginFailedUrl(req.app.config) })(
        req,
        res,
        next,
      ),
    (req, res) => res.redirect(appUrlOf(req.app.config) ?? '/'),
  ];
}

AuthRouter.get('/code', ...createSignInCallback());

// What the desktop client signs in with (Docs/Specs/iracing-account-link.md §2): public, since it is how sign-in starts.
AuthRouter.get('/desktop', (req: Request, res: Response) => {
  const desktop = desktopAuthOf(req.app.config);
  if (!desktop) {
    res.status(404).json({ message: 'Desktop sign-in is not configured' });
    return;
  }
  res.json(desktop);
});

// passport responds 401 itself when there is no valid session.
AuthRouter.get(
  '/me',
  passport.authenticate(COOKIE_STRATEGY_NAME, { session: false }),
  (req: Request, res: Response) => {
    res.json(req.user);
  },
);
