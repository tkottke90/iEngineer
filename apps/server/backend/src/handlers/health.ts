import type { Handler } from '../types/handler.js';

export const getHealth: Handler<unknown, { status: 'ok' }> = () => ({
  status: 200,
  body: { status: 'ok' },
});
