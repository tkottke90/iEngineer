import type { RequestHandler } from 'express';
import { SERVER_MAJOR, SERVER_VERSION } from '../version.js';

/** The server's version, unauthenticated: the desktop client and the web app compare against it. */
export const getVersion: RequestHandler = (_req, res) => {
  res.json({ version: SERVER_VERSION, major: SERVER_MAJOR });
};
