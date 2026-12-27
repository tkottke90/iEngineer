import type { Logger } from '@tkottke90/logger';

const EVERY_MS = 60 * 60 * 1000;

/** Records when each user last used the web app, at most hourly. Never fails the request it hangs off. */
export class WebUseTracker {
  private readonly written = new Map<number, number>();

  constructor(
    private readonly write: (userId: number, at: Date) => Promise<void>,
    private readonly logger: Logger,
    private readonly clock: () => number = Date.now,
  ) {}

  async note(userId: number): Promise<void> {
    const now = this.clock();
    const last = this.written.get(userId);
    if (last !== undefined && now - last < EVERY_MS) return;
    this.written.set(userId, now);
    try {
      await this.write(userId, new Date(now));
    } catch (error) {
      this.written.delete(userId);
      this.logger.warn('Could not record web use', { error });
    }
  }
}
