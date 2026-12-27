import { Worker } from 'node:worker_threads';
import type { RenderErrorInfo } from '@iracing-engineer/types';
import { ENTRY_TEMPLATE } from './files.js';

export interface RenderJob {
  source: { key: string; templates: Map<string, string> };
  context: object;
}

export type RenderReply = { html: string } | { error: RenderErrorInfo };

export interface RenderLimits {
  timeoutMs: number;
  /** The worker's JavaScript heap. */
  maxHeapMb: number;
  maxOutputChars: number;
  /** Jobs running or waiting; more are refused. */
  maxPending: number;
}

export type WorkerData = Pick<RenderLimits, 'maxOutputChars'>;

export const RENDER_LIMITS: RenderLimits = {
  timeoutMs: 1_000,
  maxHeapMb: 128,
  maxOutputChars: 5 * 1024 * 1024,
  maxPending: 50,
};

// Run from source (tsx) the worker is the .ts file; built, the .js one.
const WORKER_URL = new URL(
  import.meta.url.endsWith('.ts') ? './render-worker.ts' : './render-worker.js',
  import.meta.url,
);

const failure = (message: string): RenderReply => ({
  error: { message, file: ENTRY_TEMPLATE, line: null, column: null },
});

/**
 * Runs template renders in one worker thread, one at a time, so a template that loops or eats memory costs its own
 * render and not the server's event loop. A worker that overruns is killed; the next job starts another. The heap limit
 * stops data that builds up, not one huge allocation: V8 aborts the whole process on that (`"x".repeat(2e8).split("")`).
 */
export class RenderWorker {
  private worker: Promise<Worker> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private pending = 0;

  constructor(private readonly limits: RenderLimits = RENDER_LIMITS) {}

  run(job: RenderJob): Promise<RenderReply> {
    if (this.pending >= this.limits.maxPending) {
      return Promise.resolve(failure('the server is busy rendering; try again'));
    }
    this.pending++;
    const result = this.queue.then(() => this.dispatch(job)).finally(() => this.pending--);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private start(): Promise<Worker> {
    this.worker ??= new Promise<Worker>((resolve, reject) => {
      const worker = new Worker(WORKER_URL, {
        workerData: { maxOutputChars: this.limits.maxOutputChars } satisfies WorkerData,
        resourceLimits: { maxOldGenerationSizeMb: this.limits.maxHeapMb },
      });
      const gone = (err: unknown) => {
        this.worker = null;
        reject(err as Error);
      };
      // Kept for the worker's whole life: an unhandled 'error' would take the server down.
      worker.on('error', gone);
      worker.on('exit', () => gone(new Error('the render worker exited')));
      worker.once('message', () => resolve(worker));
    });
    return this.worker;
  }

  private async dispatch(job: RenderJob): Promise<RenderReply> {
    const worker = await this.start();
    // An idle worker must not keep the process alive; a busy one must.
    worker.ref();
    return new Promise((resolve) => {
      const finish = (reply: RenderReply) => {
        clearTimeout(timer);
        worker.off('message', onReply).off('error', onError).off('exit', onExit);
        worker.unref();
        resolve(reply);
      };
      const discard = (message: string) => {
        this.worker = null;
        void worker.terminate();
        finish(failure(message));
      };
      const onReply = (reply: RenderReply) => finish(reply);
      const onError = (err: Error & { code?: string }) =>
        discard(
          err.code === 'ERR_WORKER_OUT_OF_MEMORY'
            ? 'the template used too much memory'
            : 'the template could not be rendered',
        );
      const onExit = () => discard('the template could not be rendered');
      // Starts once the worker is up, so loading it does not count against the template.
      const timer = setTimeout(
        () => discard('the template took too long to render'),
        this.limits.timeoutMs,
      );
      worker.on('message', onReply).on('error', onError).on('exit', onExit);
      worker.postMessage(job);
    });
  }
}

/** The server's one render thread. */
export const renderWorker = new RenderWorker();
