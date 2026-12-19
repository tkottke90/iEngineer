import { createApp } from './app.js';

const app = await createApp();
await app.start();

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    app
      .stop()
      .catch((err: unknown) => app.app.logger.error('Shutdown failed', { error: String(err) }))
      .finally(() => process.exit(0));
  });
}
