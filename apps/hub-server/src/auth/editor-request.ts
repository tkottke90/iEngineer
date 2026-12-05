import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { EDITOR_COOKIE, editorSecret, verifyEditorCookie } from './secret.js';

/** Server-only: does this request carry a valid editor cookie? */
export function isEditorRequest(c: Context): boolean {
  return verifyEditorCookie(editorSecret(), getCookie(c, EDITOR_COOKIE));
}
