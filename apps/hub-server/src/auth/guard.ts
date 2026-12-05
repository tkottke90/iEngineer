import { defineServerMiddleware, redirect } from 'hono-preact';

// routes.ts (and so this module) is loaded in the browser too. Keep it free of
// server-only imports: the server middleware loads the cookie check lazily,
// and only the server ever runs it.

function loginUrl(path: string): string {
  return `/login?next=${encodeURIComponent(path)}`;
}

/**
 * Server guard for the editor subtree: gates page render, loaders and actions
 * together. Redirects to /login (which explains when editing is disabled).
 */
const requireEditorServer = defineServerMiddleware(async (ctx, next) => {
  const { isEditorRequest } = await import('./editor-request.js');
  if (!isEditorRequest(ctx.c)) {
    // Loader/action RPC hits /__loaders; send the user back to the page instead.
    const page = 'location' in ctx ? ctx.location.path : ctx.c.req.path;
    throw redirect(loginUrl(page.startsWith('/__') ? '/overlays' : page));
  }
  await next();
});

// Server-only: a client-side hint guard can't know whether the cookie (scoped
// to the host, not the origin) is valid, and would bounce signed-in users.
export const requireEditor = [requireEditorServer];
