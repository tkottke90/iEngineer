import type { NamespacedLogger } from '@tkottke90/logger';

/** start: run the server. warn: run it, the database was not migrated. stop: do not run it. */
export interface GateOutcome {
  action: 'start' | 'warn' | 'stop';
  lines: string[];
}

/** The `result` line of `prisma db migrate --json` (prisma@8.0.0-rc.43): the fields the gate reads. */
interface Envelope {
  ok?: boolean;
  result?: { applied?: { dirName?: string }[]; signatureHash?: string };
  error?: {
    code?: string;
    summary?: string;
    why?: string;
    nextActions?: { label?: string; command?: string }[];
  };
}

/** An unreachable database: the server starts anyway, since a PostgreSQL outage must not stop live telemetry. */
export const CONNECTION_FAILED = 'DRIVER.CONNECTION_FAILED';

// Prisma's next actions can repeat the --db URL, credentials included.
const DATABASE_URL = /postgres(?:ql)?:\/\/\S+/g;

export function redact(text: string): string {
  return text.replace(DATABASE_URL, '<database url>');
}

export function migrateArgs(url: string, advanceRef: boolean): string[] {
  return [
    'db',
    'migrate',
    '--db',
    url,
    '--json',
    '--yes',
    ...(advanceRef ? ['--advance-ref', 'db'] : ['--no-advance-ref']),
  ];
}

/** The CLI prints JSON lines (progress, then one `result`); its exit code is 0 even when the run failed. */
function resultEnvelope(stdout: string): Envelope | null {
  for (const line of stdout.trim().split('\n').reverse()) {
    try {
      const parsed = JSON.parse(line) as { kind?: unknown; envelope?: unknown };
      if (
        parsed.kind === 'result' &&
        typeof parsed.envelope === 'object' &&
        parsed.envelope !== null
      ) {
        return parsed.envelope as Envelope;
      }
    } catch {
      // Not JSON: a line the CLI printed outside its protocol.
    }
  }
  return null;
}

const shortHash = (hash: string | undefined) => (hash ? hash.slice(0, 7) : 'an unknown contract');

export function gateOutcome(stdout: string): GateOutcome {
  const envelope = resultEnvelope(stdout);
  if (!envelope) {
    const tail = redact(stdout.trim().split('\n').slice(-5).join('\n'));
    return {
      action: 'stop',
      lines: ['Migrations failed: prisma db migrate gave no result', ...(tail ? [tail] : [])],
    };
  }

  if (envelope.ok === true) {
    const applied = (envelope.result?.applied ?? []).flatMap((m) => (m.dirName ? [m.dirName] : []));
    const at = shortHash(envelope.result?.signatureHash);
    if (applied.length === 0) return { action: 'start', lines: [`Database up to date at ${at}`] };
    return {
      action: 'start',
      lines: [...applied.map((name) => `Applied migration ${name}`), `Database at ${at}`],
    };
  }

  const error = envelope.error ?? {};
  if (error.code === CONNECTION_FAILED) {
    const why = redact(error.why || error.summary || 'connection failed');
    return { action: 'warn', lines: [`Database unreachable, starting without migrating: ${why}`] };
  }

  return {
    action: 'stop',
    lines: [
      `Migrations failed (${error.code ?? 'unknown error'}): ${redact(error.summary ?? 'no summary')}`,
      ...(error.why ? [redact(error.why)] : []),
      ...(error.nextActions ?? []).flatMap((a) => {
        const text = a.command ?? a.label;
        return text ? [`  → ${redact(text)}`] : [];
      }),
    ],
  };
}

export interface GateDeps {
  /** The server's database URL, from its config. */
  url: () => string;
  /** Runs the Prisma CLI with these arguments and resolves its standard output. */
  runPrisma: (args: string[]) => Promise<string>;
  log: Pick<NamespacedLogger, 'info' | 'warn' | 'error'>;
  /** Dev advances the `db` ref (migrations/app/refs/db.json); production writes nothing to disk. */
  advanceRef: boolean;
}

/** Brings the database to the server's contract. Resolves the exit code: 0 to start the server, 1 not to. */
export async function runGate(deps: GateDeps): Promise<number> {
  let outcome: GateOutcome;
  try {
    outcome = gateOutcome(await deps.runPrisma(migrateArgs(deps.url(), deps.advanceRef)));
  } catch (error) {
    outcome = { action: 'stop', lines: [`Migrations could not run: ${redact(String(error))}`] };
  }

  for (const line of outcome.lines) {
    if (outcome.action === 'start') deps.log.info(line);
    else if (outcome.action === 'warn') deps.log.warn(line);
    else deps.log.error(line);
  }
  return outcome.action === 'stop' ? 1 : 0;
}
