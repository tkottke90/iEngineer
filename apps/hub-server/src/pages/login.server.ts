import { defineAction, defineLoader } from 'hono-preact';
import { deleteCookie, setCookie } from 'hono/cookie';
import {
  EDITOR_COOKIE,
  EDITOR_COOKIE_TTL_S,
  editorSecret,
  secretsMatch,
  signEditorCookie,
} from '../auth/secret.js';
import { isEditorRequest } from '../auth/editor-request.js';
import { logger } from '../logger.js';

export interface LoginState {
  enabled: boolean;
  authed: boolean;
}

export interface LoginResult {
  ok: boolean;
  error: string | null;
}

export const serverLoaders = {
  default: defineLoader<LoginState>(async (ctx) => ({
    enabled: editorSecret() !== null,
    authed: isEditorRequest(ctx.c),
  })),
};

export const serverActions = {
  login: defineAction<{ secret: string }, LoginResult>(async (ctx, payload) => {
    const secret = editorSecret();
    if (!secret) {
      return { ok: false, error: 'Editing is disabled: set HUB_SECRET on the hub.' };
    }
    if (typeof payload?.secret !== 'string' || !secretsMatch(payload.secret, secret)) {
      // Slow down guessing on the LAN.
      await new Promise((r) => setTimeout(r, 500));
      logger.warn('[auth] Editor login failed', {
        ip: ctx.c.req.header('x-forwarded-for') ?? null,
      });
      return { ok: false, error: 'That secret is not correct.' };
    }
    setCookie(ctx.c, EDITOR_COOKIE, signEditorCookie(secret), {
      httpOnly: true,
      sameSite: 'Strict',
      path: '/',
      maxAge: EDITOR_COOKIE_TTL_S,
    });
    return { ok: true, error: null };
  }),
  logout: defineAction<void, LoginResult>(async (ctx) => {
    deleteCookie(ctx.c, EDITOR_COOKIE, { path: '/' });
    return { ok: true, error: null };
  }),
};
