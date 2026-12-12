import { Response, Router, Request } from "express";
import passport from "passport";
import { endSession, OIDC_STRATEGY_NAME } from "../entities/auth-strategies.js";


export const AuthRouter = Router();

AuthRouter.get('/login', passport.authenticate(OIDC_STRATEGY_NAME, { session: false }));

AuthRouter.get('/logout', async (req: Request, res: Response) => {
  res.redirect(await endSession(req, res));
});

AuthRouter.get(
  '/code',
  passport.authenticate(OIDC_STRATEGY_NAME, { session: false, failureRedirect: '/login', failureMessage: true }),
  function(req: Request, res: Response) {
    res.redirect('/')
  }
)

AuthRouter.get('/me', (req: Request, res: Response) => {
  


});