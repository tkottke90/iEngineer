#!/usr/bin/env node
/**
 * Records what a driver swap looks like on the wire, so the multi-driver
 * design's open questions can be measured at a real team session
 * (Docs/Specs/multi-driver-tracking.md, "What the real data showed"):
 *   - how long the session YAML takes to show a new driver;
 *   - what the live stream does while the player is out of the car.
 *
 * Writes JSON lines, one per observation, each with the local receive time `t`
 * (ms) and the publisher timestamp `_ts` where there is one:
 *   session_event  every iracing:events:session payload, in full (drivers[]); the
 *                  latest one already published is recorded first, with snapshot: true
 *   connection     every iracing:events:connection payload
 *   pit_road       a car's CarIdxOnPitRoad edge (15 Hz stream), with its lap count
 *   live_change    a change of IsOnTrack, OnPitRoad, PlayerCar*IncidentCount, ... (60 Hz)
 *   heartbeat      once a second: entries seen on each telemetry stream in that
 *                  second and the last _ts, so a stopped or frozen stream shows
 *
 * With --full it also records every telemetry entry, as published, for
 * Docs/Specs/crash-telemetry-capture.md:
 *   live_entry     one iracing:telemetry:live entry: its stream id and `fields`, every
 *                  field with the SDK name and the wire encoding (arrays stay JSON strings)
 *   session_entry  the same for iracing:telemetry:session
 *   note           a line typed on stdin (only when stdin is a terminal)
 * That is about 10 MB a minute. The *_entry lines make a recording the simulator can
 * replay (`--fixture`), so they are written as read, with nothing decoded.
 *
 * It reads with plain XREAD from each stream's last entry at the start and never joins
 * a consumer group, so it cannot take entries away from the hub.
 *
 * Usage:
 *   node scripts/record-session-events.mjs [--out FILE] [--redis-url URL] [--full]
 *   (default FILE: session-record-<timestamp>.jsonl, default URL: $REDIS_URL or
 *   redis://localhost:6379). Stop with Ctrl+C.
 */
import Redis from 'ioredis';
import { createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? def : args[i + 1];
};
const REDIS_URL = opt('redis-url', process.env.REDIS_URL ?? 'redis://localhost:6379');
const full = args.includes('--full');
const outFile = opt(
  'out',
  `session-record-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`,
);

const STREAMS = {
  sessionEvent: 'iracing:events:session',
  connection: 'iracing:events:connection',
  session: 'iracing:telemetry:session',
  live: 'iracing:telemetry:live',
};
const LIVE_WATCH = [
  'IsOnTrack',
  'OnPitRoad',
  'PlayerCarInPitStall',
  'PitstopActive',
  'SessionNum',
  'PlayerCarIdx',
  'PlayerCarMyIncidentCount',
  'PlayerCarTeamIncidentCount',
  'PlayerCarDriverIncidentCount',
];

const out = createWriteStream(outFile, { flags: 'a' });
const write = (obj) => out.write(`${JSON.stringify({ t: Date.now(), ...obj })}\n`);

const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
redis.on('error', (e) => console.error(`record-session-events: redis: ${e.message}`));

const seen = { session: 0, live: 0 };
const lastTs = { session: null, live: null };
const prevLive = new Map();
let prevPit = [];
let stopping = false;

function fieldsOf(flat) {
  const o = {};
  for (let i = 0; i + 1 < flat.length; i += 2) o[flat[i]] = flat[i + 1];
  return o;
}

function tryJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function onSessionEvent(id, f) {
  write({ kind: 'session_event', id, payload: tryJson(f.payload) ?? f.payload });
}

function onConnection(id, f) {
  write({ kind: 'connection', id, payload: tryJson(f.payload) ?? f.payload });
}

function onSession(id, f) {
  seen.session++;
  lastTs.session = f._ts ?? null;
  if (full) write({ kind: 'session_entry', id, fields: f });
  const pit = tryJson(f.CarIdxOnPitRoad);
  if (!Array.isArray(pit)) return;
  const laps = tryJson(f.CarIdxLapCompleted) ?? [];
  pit.forEach((on, carIdx) => {
    if (prevPit.length && prevPit[carIdx] === on) return;
    // The first frame reports the starting state only for cars already on pit road.
    if (!prevPit.length && !on) return;
    write({
      kind: 'pit_road',
      carIdx,
      onPitRoad: on,
      lapCompleted: laps[carIdx] ?? null,
      _ts: f._ts ?? null,
    });
  });
  prevPit = pit;
}

function onLive(id, f) {
  seen.live++;
  lastTs.live = f._ts ?? null;
  if (full) write({ kind: 'live_entry', id, fields: f });
  for (const name of LIVE_WATCH) {
    if (!(name in f)) continue;
    const v = f[name];
    if (prevLive.get(name) === v) continue;
    write({
      kind: 'live_change',
      variable: name,
      from: prevLive.has(name) ? prevLive.get(name) : null,
      to: v,
      _ts: f._ts ?? null,
    });
    prevLive.set(name, v);
  }
}

const handlers = {
  [STREAMS.sessionEvent]: onSessionEvent,
  [STREAMS.connection]: onConnection,
  [STREAMS.session]: onSession,
  [STREAMS.live]: onLive,
};

const heartbeat = setInterval(() => {
  write({
    kind: 'heartbeat',
    sessionEntries: seen.session,
    liveEntries: seen.live,
    sessionTs: lastTs.session,
    liveTs: lastTs.live,
  });
  seen.session = 0;
  seen.live = 0;
}, 1000);

async function main() {
  const names = Object.values(STREAMS);
  // Each stream's last id now, not "$": a "$" that is passed again after a read that returned
  // nothing for that stream means "from this call", and skips what arrived in between.
  const ids = [];
  for (const name of names) {
    const [last] = await redis.xrevrange(name, '+', '-', 'COUNT', 1);
    ids.push(last ? last[0] : '0-0');
  }
  let host = REDIS_URL;
  try {
    const u = new URL(REDIS_URL);
    host = `${u.hostname}:${u.port || 6379}`; // never log credentials
  } catch {
    /* keep as given */
  }
  write({ kind: 'start', redis: host, streams: names, watching: LIVE_WATCH, full });
  console.log(`recording${full ? ' every entry' : ''} to ${outFile} (Ctrl+C to stop)`);
  if (full && process.stdin.isTTY) {
    createInterface({ input: process.stdin }).on('line', (text) => {
      if (text.trim()) write({ kind: 'note', text: text.trim() });
    });
    console.log('type a line and press Enter to add a note to the recording');
  }

  // Started mid-session? Capture the session info already published, so the
  // first driver list is on record.
  const [latest] = await redis.xrevrange(STREAMS.sessionEvent, '+', '-', 'COUNT', 1);
  if (latest) {
    write({
      kind: 'session_event',
      id: latest[0],
      snapshot: true,
      payload: tryJson(fieldsOf(latest[1]).payload),
    });
  }

  while (!stopping) {
    const res = await redis.xread('COUNT', 500, 'BLOCK', 500, 'STREAMS', ...names, ...ids);
    if (!res) continue;
    for (const [stream, entries] of res) {
      const i = names.indexOf(stream);
      for (const [id, flat] of entries) {
        ids[i] = id;
        handlers[stream](id, fieldsOf(flat));
      }
    }
  }
}

function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(heartbeat);
  write({ kind: 'stop' });
  out.end(() => {
    redis.disconnect();
    process.exit(0);
  });
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

main().catch((e) => {
  console.error(`record-session-events: ${e.message}`);
  process.exit(1);
});
