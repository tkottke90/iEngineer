/**
 * At most `perUser` tasks running per user; the rest wait in order. One user's heavy queries can then hold only a few
 * of the explorer pool's connections.
 */
export class UserLimiter {
  private readonly running = new Map<number, number>();
  private readonly waiting = new Map<number, (() => void)[]>();

  constructor(private readonly perUser: number) {}

  async run<T>(userId: number, task: () => Promise<T>): Promise<T> {
    await this.acquire(userId);
    try {
      return await task();
    } finally {
      this.release(userId);
    }
  }

  private acquire(userId: number): Promise<void> {
    const n = this.running.get(userId) ?? 0;
    if (n < this.perUser) {
      this.running.set(userId, n + 1);
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const queue = this.waiting.get(userId) ?? [];
      queue.push(resolve);
      this.waiting.set(userId, queue);
    });
  }

  private release(userId: number): void {
    const queue = this.waiting.get(userId);
    const next = queue?.shift();
    if (queue?.length === 0) this.waiting.delete(userId);
    // The slot passes straight to the next waiter, so the running count stays as it is.
    if (next) return next();
    const n = (this.running.get(userId) ?? 1) - 1;
    if (n > 0) this.running.set(userId, n);
    else this.running.delete(userId);
  }
}
