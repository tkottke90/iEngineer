import type nunjucks from 'nunjucks';
import { createEnvironment, parseNunjucksError, remember } from './environment.js';
import { ENTRY_TEMPLATE } from './files.js';
import type { ChildMessage, RenderJob, RenderReply } from './render-process-host.js';

// The child process templates run in. It does one job at a time, and the host kills it when a job overruns.

const send = (message: ChildMessage) => process.send!(message);
const maxOutputChars = Number(process.argv[2]);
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

process.on('message', ({ source, context }: RenderJob) => {
  const reply = (result: RenderReply) => send({ type: 'reply', reply: result });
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

// The server is gone.
process.on('disconnect', () => process.exit());
send({ type: 'ready' });
