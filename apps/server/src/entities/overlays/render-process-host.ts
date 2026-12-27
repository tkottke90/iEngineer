import { fork, type ChildProcess } from 'node:child_process';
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
  /** Jobs running or waiting; more are refused. */
  maxPending: number;
}

/** What the child sends. Anything else on the channel (a dev loader's own messages) is ignored. */
export type ChildMessage = { type: 'ready' } | { type: 'reply'; reply: RenderReply };

export const RENDER_LIMITS: RenderLimits = {
  timeoutMs: 1_000,
  maxHeapMb: 128,
  maxOutputChars: 5 * 1024 * 1024,
  maxPending: 50,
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
 * Runs template renders in one child process, one at a time. A template that loops costs its own render and not the
 * server's event loop, and one that eats memory takes down the child and not the server: V8 aborts the whole process on
 * one huge allocation, which a worker thread would share with the server. A child that overruns is killed; the next job
 * starts another. The child gets none of the server's environment, where its secrets are.
 */
export class RenderProcess {
  private child: Promise<ChildProcess> | null = null;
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

  private async dispatch(job: RenderJob): Promise<RenderReply> {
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

/** The server's one render process. */
export const renderProcess = new RenderProcess();
