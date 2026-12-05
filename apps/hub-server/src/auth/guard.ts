import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { defineClientMiddleware, defineServerMiddleware, redirect } from 'hono-preact';
import { EDITOR_COOKIE, editorSecret, verifyEditorCookie } from './secret.js';
import { EDITOR_HINT_KEY } from './hint.js';

export function isEditorRequest(c: Context): boolean {
  return verifyEditorCookie(editorSecret(), getCookie(c, EDITOR_COOKIE));
}

function loginUrl(path: string): string {
  return `/login?next=${encodeURIComponent(path)}`;
}

/**
 * Server guard for the editor subtree: gates page render, loaders and actions
 * together. Redirects to /login (which explains when editing is disabled).
 */
const requireEditorServer = defineServerMiddleware(async (ctx, next) => {
  if (!isEditorRequest(ctx.c)) {
    // Loader/action RPC hits /__loaders; send the user back to the page instead.
    const page = 'location' in ctx ? ctx.location.path : ctx.c.req.path;
    throw redirect(loginUrl(page.startsWith('/__') ? '/overlays' : page));
  }
  await next();
});

/** Client shortcut: skip a flash of the editor when the hint is missing. */
const requireEditorClient = defineClientMiddleware(async (_ctx, next) => {
  if (typeof window !== 'undefined') {
    let hinted = false;
    try {
      hinted = window.localStorage.getItem(EDITOR_HINT_KEY) === '1';
    } catch {
      hinted = true; // storage blocked: let the server guard decide
    }
    if (!hinted) throw redirect(loginUrl(window.location.pathname));
  }
  await next();
});

export const requireEditor = [requireEditorServer, requireEditorClient];
