import { fork, type ChildProcess } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { RenderErrorInfo } from '@iracing-engineer/types';
import { ENTRY_TEMPLATE } from './files.js';

export interface RenderJob {
  source: { key: string; templates: Map<string, string> };
  context: object;
}

export type RenderReply = { html: string } | { error: RenderErrorInfo };

export interface RenderLimits {
  timeoutMs: number;
  /** The child's JavaScript heap. */
  maxHeapMb: number;
  maxOutputChars: number;
  /** Renders that run at once, each in its own child. */
  processes: number;
  /** Jobs running or waiting; more are refused. */
  maxPending: number;
  /** The same for one template, so reloading a slow one cannot fill the queue. */
  maxPendingPerTemplate: number;
}

/** What the child sends. Anything else on the channel (a dev loader's own messages) is ignored. */
export type ChildMessage = { type: 'ready' } | { type: 'reply'; reply: RenderReply };

export const RENDER_LIMITS: RenderLimits = {
  timeoutMs: 1_000,
  maxHeapMb: 128,
  maxOutputChars: 5 * 1024 * 1024,
  processes: Math.min(4, Math.max(2, availableParallelism() - 1)),
  maxPending: 50,
  maxPendingPerTemplate: 10,
};

// Run from source (tsx) the child is the .ts file; built, the .js one.
const CHILD_PATH = fileURLToPath(
  new URL(
    import.meta.url.endsWith('.ts') ? './render-process.ts' : './render-process.js',
    import.meta.url,
  ),
);

const failure = (message: string): RenderReply => ({
  error: { message, file: ENTRY_TEMPLATE, line: null, column: null },
});

/**
 * One child process rendering one job at a time. A template that loops costs its own render and not the server's event
 * loop, and one that eats memory takes down the child and not the server: V8 aborts the whole process on one huge
 * allocation, which a worker thread would share with the server. A child that overruns is killed; the next job starts
 * another. The child gets none of the server's environment, where its secrets are.
 */
class RenderChild {
  private child: Promise<ChildProcess> | null = null;

  constructor(private readonly limits: RenderLimits) {}

  /** Whether a process is up, or on its way. */
  get started(): boolean {
    return this.child !== null;
  }

  private start(): Promise<ChildProcess> {
    this.child ??= new Promise<ChildProcess>((resolve, reject) => {
      const child = fork(CHILD_PATH, [String(this.limits.maxOutputChars)], {
        // A debugger's port is taken by the server, so the child gets no --inspect.
        execArgv: [
          ...process.execArgv.filter((arg) => !arg.startsWith('--inspect')),
          `--max-old-space-size=${this.limits.maxHeapMb}`,
        ],
        env: {},
        // Carries the templates' Map.
        serialization: 'advanced',
        // V8 prints a crash report when a template exhausts it; the render error says what matters.
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      });
      const gone = (err: Error) => {
        this.child = null;
        reject(err);
      };
      // Kept for the child's whole life: an unhandled 'error' would take the server down.
      child.on('error', gone);
      child.on('exit', () => gone(new Error('the render process exited')));
      const onReady = (message: ChildMessage) => {
        if (message.type !== 'ready') return;
        child.off('message', onReady);
        resolve(child);
      };
      child.on('message', onReady);
    });
    return this.child;
  }

  async render(job: RenderJob): Promise<RenderReply> {
    const child = await this.start();
    // An idle child must not keep the server alive; a busy one must.
    child.ref();
    child.channel?.ref();
    return new Promise((resolve) => {
      const finish = (reply: RenderReply) => {
        clearTimeout(timer);
        child.off('message', onMessage).off('exit', onExit);
        child.unref();
        child.channel?.unref();
        resolve(reply);
      };
      const discard = (message: string) => {
        this.child = null;
        child.kill('SIGKILL');
        finish(failure(message));
      };
      const onMessage = (message: ChildMessage) => {
        if (message.type === 'reply') finish(message.reply);
      };
      // Running out of memory is what ends a child in the middle of a render.
      const onExit = () => discard('the template used too much memory');
      // Starts once the child is up, so loading it does not count against the template.
      const timer = setTimeout(
        () => discard('the template took too long to render'),
        this.limits.timeoutMs,
      );
      child.on('message', onMessage).on('exit', onExit);
      child.send(job, (err) => {
        if (err) discard('the template could not be rendered');
      });
    });
  }
}

interface Waiting {
  job: RenderJob;
  resolve: (reply: RenderReply) => void;
  reject: (err: unknown) => void;
}

/**
 * Shares renders out over a few children. A template renders in one child at a time, so a slow one holds one child
 * however often it is asked for, and other templates go past it.
 */
export class RenderPool {
  private readonly idle: RenderChild[];
  private readonly waiting: Waiting[] = [];
  private readonly rendering = new Set<string>();
  /** Jobs running or waiting, by template. */
  private readonly pending = new Map<string, number>();
  private total = 0;

  constructor(private readonly limits: RenderLimits = RENDER_LIMITS) {
    this.idle = Array.from({ length: limits.processes }, () => new RenderChild(limits));
  }

  run(job: RenderJob): Promise<RenderReply> {
    const { key } = job.source;
    const ofTemplate = this.pending.get(key) ?? 0;
    if (this.total >= this.limits.maxPending || ofTemplate >= this.limits.maxPendingPerTemplate) {
      return Promise.resolve(failure('the server is busy rendering; try again'));
    }
    this.total++;
    this.pending.set(key, ofTemplate + 1);
    return new Promise((resolve, reject) => {
      this.waiting.push({ job, resolve, reject });
      this.assign();
    });
  }

  /** Hands waiting jobs to idle children, oldest first, passing over templates already rendering. */
  private assign(): void {
    while (this.idle.length > 0) {
      const next = this.waiting.findIndex((w) => !this.rendering.has(w.job.source.key));
      if (next === -1) return;
      const [{ job, resolve, reject }] = this.waiting.splice(next, 1);
      // A process already up before one that has to be started.
      const up = this.idle.findIndex((child) => child.started);
      const [child] = this.idle.splice(Math.max(up, 0), 1);
      this.rendering.add(job.source.key);
      void child
        .render(job)
        .then(resolve, reject)
        .finally(() => this.release(job.source.key, child));
    }
  }

  private release(key: string, child: RenderChild): void {
    this.idle.push(child);
    this.rendering.delete(key);
    this.total--;
    const left = this.pending.get(key)! - 1;
    if (left > 0) this.pending.set(key, left);
    else this.pending.delete(key);
    this.assign();
  }
}

/** The server's one pool of render processes. */
export const renderPool = new RenderPool();
