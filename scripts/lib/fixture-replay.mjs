/**
 * Turns a recording (or a fixture cut from one by `scenario-report --fixture-out`) into the
 * XADDs that replay it, for `simulate-session.mjs --fixture`
 * (Docs/Specs/crash-telemetry-capture.md). Pure: the simulator does the waiting and the writing.
 */

const STREAMS = {
  live: 'iracing:telemetry:live',
  session: 'iracing:telemetry:session',
  sessionEvent: 'iracing:events:session',
  connection: 'iracing:events:connection',
};
/** The simulator's own trim lengths for each stream. */
const MAXLEN = { live: 3600, session: 900 };

/**
 * @param lines   the recording's lines, as strings or parsed
 * @param opts.speed      time compression: 10 plays ten times faster [1]
 * @param opts.startMs    the wall clock the replay starts at: entries are re-stamped from it
 * @param opts.clientId   replaces the recorded client id on every entry and event
 * @param opts.subSession replaces the session event's sub_session_id, so a replay can be a new session
 * @returns `{ steps: [{ atMs, args }], durationMs, clientId }`, `args` being the XADD arguments after the command
 */
export function planReplay(lines, { speed = 1, startMs, clientId, subSession } = {}) {
  const parsed = lines
    .map((l) => (typeof l === 'string' ? (l.trim() ? JSON.parse(l) : null) : l))
    .filter(Boolean);
  const entries = parsed.filter((p) => p.kind === 'live_entry' || p.kind === 'session_entry');
  if (!entries.length) throw new Error('the fixture has no live_entry or session_entry lines');
  const msOf = (p) => (Number(p.fields?._ts) > 0 ? Number(p.fields._ts) : p.t);
  const ts0 = msOf(entries[0]);
  const recv0 = entries[0].t;
  const recordedClient = entries[0].fields?._client;
  const client = clientId ?? recordedClient ?? 'fixture-client';

  const steps = [];
  const event = (stream, payload, atMs) => ({
    atMs,
    args: [
      stream,
      '*',
      'payload',
      JSON.stringify({ ...payload, ts: Math.round(startMs + atMs), client_id: client }),
    ],
  });

  for (const p of parsed) {
    if (p.kind === 'live_entry' || p.kind === 'session_entry') {
      const which = p.kind === 'live_entry' ? 'live' : 'session';
      const atMs = (msOf(p) - ts0) / speed;
      const fields = { ...p.fields, _ts: String(Math.round(startMs + atMs)) };
      if (clientId) fields._client = clientId;
      steps.push({
        atMs,
        args: [
          STREAMS[which],
          'MAXLEN',
          '~',
          String(MAXLEN[which]),
          '*',
          ...Object.entries(fields).flat(),
        ],
      });
    } else if (p.kind === 'session_event') {
      const atMs = p.snapshot ? 0 : Math.max(0, (p.t - recv0) / speed);
      const payload = { ...p.payload };
      if (subSession !== undefined) payload.sub_session_id = subSession;
      steps.push(event(STREAMS.sessionEvent, payload, atMs));
    } else if (p.kind === 'connection') {
      steps.push(event(STREAMS.connection, p.payload ?? {}, Math.max(0, (p.t - recv0) / speed)));
    }
  }
  if (!steps.some((s) => s.args[0] === STREAMS.connection))
    steps.unshift(event(STREAMS.connection, { status: 'Connected' }, 0));
  steps.sort((a, b) => a.atMs - b.atMs); // stable: the order in the file breaks ties
  return { steps, durationMs: steps.at(-1).atMs, clientId: client };
}
