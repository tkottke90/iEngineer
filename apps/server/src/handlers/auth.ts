import { Response, Router, Request } from "express";
import passport from "passport";
import { COOKIE_STRATEGY_NAME, endSession, OIDC_STRATEGY_NAME } from "../entities/auth-strategies.js";


export const AuthRouter = Router();

AuthRouter.get('/login', passport.authenticate(OIDC_STRATEGY_NAME, { session: false }));

AuthRouter.get('/logout', async (req: Request, res: Response) => {
  res.redirect(await endSession(req, res));
});

AuthRouter.get(
  '/code',
  passport.authenticate(OIDC_STRATEGY_NAME, { session: false, failureRedirect: '/?login=failed' }),
  function(req: Request, res: Response) {
    res.redirect('/')
  }
)

// passport responds 401 itself when there is no valid session.
AuthRouter.get(
  '/me',
  passport.authenticate(COOKIE_STRATEGY_NAME, { session: false }),
  (req: Request, res: Response) => {
    res.json(req.user);
  }
);
