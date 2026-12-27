import { parentPort, workerData } from 'node:worker_threads';
import type nunjucks from 'nunjucks';
import { createEnvironment, parseNunjucksError, remember } from './environment.js';
import { ENTRY_TEMPLATE } from './files.js';
import type { RenderJob, RenderReply, WorkerData } from './render-worker-host.js';

// The thread templates run in. It does one job at a time, and the host kills it when a job overruns.

const port = parentPort!;
const { maxOutputChars } = workerData as WorkerData;
const environments = new Map<string, nunjucks.Environment>();

const failed = (message: string): RenderReply => ({
  error: { message, file: ENTRY_TEMPLATE, line: null, column: null },
});

function environmentFor({ key, templates }: RenderJob['source']): nunjucks.Environment {
  let env = environments.get(key);
  if (!env) {
    env = createEnvironment(templates);
    remember(environments, key, env);
  }
  return env;
}

port.on('message', ({ source, context }: RenderJob) => {
  const reply = (result: RenderReply) => port.postMessage(result);
  try {
    // The callback form: with the sync one, errors in included templates are thrown from Nunjucks' own task queue.
    environmentFor(source).render(ENTRY_TEMPLATE, context, (err, html) => {
      if (err) return reply({ error: parseNunjucksError(err) });
      const out = html ?? '';
      reply(out.length > maxOutputChars ? failed('the page is too large') : { html: out });
    });
  } catch (err) {
    reply({ error: parseNunjucksError(err) });
  }
});

port.postMessage('ready');
