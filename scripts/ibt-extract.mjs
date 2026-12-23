#!/usr/bin/env node
/**
 * Shrinks an iRacing disk-telemetry file (.ibt, often hundreds of MB) into a
 * small folder you can read, diff or attach to an issue:
 *
 *   summary.json  header, duration, laps, the Drivers list from the session
 *                 YAML, and car_idx values that have more than one driver entry
 *   session.yaml  the session-info YAML stored in the file
 *   samples.csv   selected variables, downsampled (default 1 Hz)
 *   changes.csv   every change of the watched discrete variables, at full
 *                 resolution (in-car state, incident counters, pit state, ...)
 *
 * The file is streamed in chunks and never loaded whole. An .ibt holds one
 * YAML snapshot taken when logging started and only the player's car, and only
 * while the player is in the car. It has no CarIdx* arrays and no history of
 * the YAML changing.
 *
 * Usage:
 *   node scripts/ibt-extract.mjs <file.ibt> [--out DIR] [--hz 1]
 *        [--vars A,B,C] [--watch A,B,C] [--list-vars]
 *
 *   --out DIR     output folder (default: <file>.extract next to the input)
 *   --hz N        sample rate for samples.csv (default 1, max = tick rate)
 *   --vars LIST   replace the default sampled variables
 *   --watch LIST  replace the default watched variables
 *   --list-vars   print every variable in the file and exit
 */
import { open, mkdir, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { basename, dirname, join, resolve } from 'node:path';

const DEFAULT_VARS = [
  'SessionTime',
  'SessionNum',
  'SessionState',
  'SessionFlags',
  'Lap',
  'LapCompleted',
  'LapDistPct',
  'Speed',
  'Throttle',
  'Brake',
  'Gear',
  'RPM',
  'FuelLevel',
  'OnPitRoad',
  'IsOnTrack',
  'IsOnTrackCar',
  'IsInGarage',
  'PlayerCarInPitStall',
  'PitstopActive',
  'PlayerCarTowTime',
  'PitRepairLeft',
  'PitOptRepairLeft',
  'PitSvFlags',
  'PlayerCarMyIncidentCount',
  'PlayerCarTeamIncidentCount',
  'PlayerCarDriverIncidentCount',
];
const DEFAULT_WATCH = [
  'SessionNum',
  'SessionState',
  'SessionFlags',
  'PlayerCarIdx',
  'IsOnTrack',
  'IsOnTrackCar',
  'IsInGarage',
  'OnPitRoad',
  'PlayerCarInPitStall',
  'PitstopActive',
  'PlayerCarTowTime',
  'PitRepairLeft',
  'PitOptRepairLeft',
  'PitSvFlags',
  'PlayerCarMyIncidentCount',
  'PlayerCarTeamIncidentCount',
  'PlayerCarDriverIncidentCount',
];

// irsdk variable types
const T = { char: 0, bool: 1, int: 2, bitfield: 3, float: 4, double: 5 };
const TYPE_NAME = ['char', 'bool', 'int', 'bitfield', 'float', 'double'];
const TYPE_SIZE = [1, 1, 4, 4, 4, 8];

const HEADER_SIZE = 144; // irsdk_header (112) + disk sub-header (32)
const VAR_HEADER_SIZE = 144;

function parseArgs(argv) {
  const out = {
    file: null,
    outDir: null,
    hz: 1,
    vars: null,
    watch: null,
    list: false,
    chunk: 4096,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) fail(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--out') out.outDir = next();
    else if (a === '--hz') out.hz = Number(next());
    else if (a === '--vars')
      out.vars = next()
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    else if (a === '--watch')
      out.watch = next()
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    else if (a === '--list-vars') out.list = true;
    else if (a === '--chunk-records')
      out.chunk = Number(next()); // test hook
    else if (a === '-h' || a === '--help') usage(0);
    else if (a.startsWith('-')) fail(`unknown option ${a}`);
    else if (!out.file) out.file = a;
    else fail(`unexpected argument ${a}`);
  }
  if (!out.file) usage(1);
  if (!(out.hz > 0)) fail('--hz must be a positive number');
  if (!(out.chunk >= 1)) fail('--chunk-records must be at least 1');
  return out;
}

function usage(code) {
  console.error(
    'Usage: node scripts/ibt-extract.mjs <file.ibt> [--out DIR] [--hz 1] [--vars A,B] [--watch A,B] [--list-vars]',
  );
  process.exit(code);
}

function fail(msg) {
  console.error(`ibt-extract: ${msg}`);
  process.exit(1);
}

function cString(buf, start, len) {
  const slice = buf.subarray(start, start + len);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? len : end).toString('latin1');
}

function decodeYaml(buf) {
  const end = buf.indexOf(0);
  const bytes = end === -1 ? buf : buf.subarray(0, end);
  try {
    return new TextDecoder('windows-1252').decode(bytes);
  } catch {
    return bytes.toString('latin1');
  }
}

async function readAt(fh, position, length) {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await fh.read(buf, done, length - done, position + done);
    if (bytesRead === 0) break;
    done += bytesRead;
  }
  return done === length ? buf : buf.subarray(0, done);
}

function readHeader(buf) {
  if (buf.length < HEADER_SIZE) fail('file is too small to be an .ibt');
  const h = {
    version: buf.readInt32LE(0),
    status: buf.readInt32LE(4),
    tickRate: buf.readInt32LE(8),
    sessionInfoUpdate: buf.readInt32LE(12),
    sessionInfoLen: buf.readInt32LE(16),
    sessionInfoOffset: buf.readInt32LE(20),
    numVars: buf.readInt32LE(24),
    varHeaderOffset: buf.readInt32LE(28),
    numBuf: buf.readInt32LE(32),
    bufLen: buf.readInt32LE(36),
    bufOffset: buf.readInt32LE(52),
    startDate: Number(buf.readBigInt64LE(112)),
    startTime: buf.readDoubleLE(120),
    endTime: buf.readDoubleLE(128),
    lapCount: buf.readInt32LE(136),
    recordCount: buf.readInt32LE(140),
  };
  const sane =
    h.tickRate > 0 &&
    h.tickRate <= 360 &&
    h.numVars > 0 &&
    h.numVars < 10_000 &&
    h.bufLen > 0 &&
    h.bufLen < 1_000_000 &&
    h.sessionInfoLen >= 0 &&
    h.sessionInfoOffset > 0 &&
    h.varHeaderOffset > 0 &&
    h.bufOffset > 0;
  if (!sane) fail('header values are not plausible; is this an .ibt file?');
  return h;
}

function readVars(buf, numVars) {
  const vars = new Map();
  for (let i = 0; i < numVars; i++) {
    const o = i * VAR_HEADER_SIZE;
    if (o + VAR_HEADER_SIZE > buf.length) fail('variable table is truncated');
    const type = buf.readInt32LE(o);
    if (type < 0 || type >= TYPE_NAME.length) continue;
    const name = cString(buf, o + 16, 32);
    vars.set(name, {
      name,
      type,
      offset: buf.readInt32LE(o + 4),
      count: buf.readInt32LE(o + 8),
      unit: cString(buf, o + 112, 32),
      desc: cString(buf, o + 48, 64),
    });
  }
  return vars;
}

function readValue(view, v) {
  switch (v.type) {
    case T.bool:
      return view.getUint8(v.offset) ? 1 : 0;
    case T.int:
      return view.getInt32(v.offset, true);
    case T.bitfield:
      return view.getUint32(v.offset, true);
    case T.float:
      return view.getFloat32(v.offset, true);
    case T.double:
      return view.getFloat64(v.offset, true);
    default:
      return null;
  }
}

// Floats carry ~7 significant digits; doubles (SessionTime) need more to keep ms.
function fmt(n, type = T.float) {
  if (n === null || !Number.isFinite(n)) return '';
  return Number.isInteger(n)
    ? String(n)
    : String(Number(n.toPrecision(type === T.double ? 12 : 7)));
}

/** Pulls the Drivers entries out of the session YAML without a YAML parser. */
function parseDrivers(yaml) {
  const lines = yaml.split(/\r?\n/);
  const start = lines.findIndex((l) => /^\s*Drivers:\s*$/.test(l));
  if (start === -1) return [];
  const drivers = [];
  let cur = null;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^\S/.test(line)) break; // next top-level section
    const first = /^\s*-\s+CarIdx:\s*(\d+)/.exec(line);
    if (first) {
      cur = { carIdx: Number(first[1]) };
      drivers.push(cur);
      continue;
    }
    const kv = /^\s{2,}(\w+):\s*(.*?)\s*$/.exec(line);
    if (kv && cur && KEEP.has(kv[1]))
      cur[kv[1]] = /^-?\d+$/.test(kv[2]) ? Number(kv[2]) : kv[2].replace(/^"(.*)"$/, '$1');
  }
  return drivers;
}
const KEEP = new Set([
  'UserName',
  'UserID',
  'TeamID',
  'TeamName',
  'CarNumber',
  'CarClassID',
  'CurDriverIncidentCount',
  'TeamIncidentCount',
  'IsSpectator',
  'CarIsPaceCar',
]);

function rootField(yaml, key) {
  const m = new RegExp(`^\\s*${key}:\\s*(.*?)\\s*$`, 'm').exec(yaml);
  return m ? m[1] : null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const path = resolve(args.file);
  const fh = await open(path, 'r').catch((e) =>
    fail(`cannot open ${path}: ${e.code ?? e.message}`),
  );
  const size = (await fh.stat()).size;

  const header = readHeader(await readAt(fh, 0, HEADER_SIZE));
  const varBuf = await readAt(fh, header.varHeaderOffset, header.numVars * VAR_HEADER_SIZE);
  const vars = readVars(varBuf, header.numVars);

  if (args.list) {
    for (const v of vars.values()) {
      console.log(
        `${v.name}\t${TYPE_NAME[v.type]}${v.count > 1 ? `[${v.count}]` : ''}\t${v.unit}\t${v.desc}`,
      );
    }
    await fh.close();
    return;
  }

  const yaml = decodeYaml(await readAt(fh, header.sessionInfoOffset, header.sessionInfoLen));

  // recordCount is 0 or stale in a file that was still being written.
  const available = Math.floor((size - header.bufOffset) / header.bufLen);
  const records = header.recordCount > 0 ? Math.min(header.recordCount, available) : available;
  if (records <= 0) fail('file has no telemetry records');

  const pick = (names, label) => {
    const out = [];
    for (const n of names) {
      const v = vars.get(n);
      if (!v) console.error(`ibt-extract: ${label}: no variable "${n}" in this file, skipped`);
      else if (v.count !== 1 || v.type === T.char)
        console.error(`ibt-extract: ${label}: "${n}" is not a scalar, skipped`);
      else if (v.offset + TYPE_SIZE[v.type] > header.bufLen)
        console.error(`ibt-extract: ${label}: "${n}" lies outside the record, skipped`);
      else out.push(v);
    }
    return out;
  };
  const sampled = pick(args.vars ?? DEFAULT_VARS, 'vars');
  const watched = pick(args.watch ?? DEFAULT_WATCH, 'watch');
  const timeVar = vars.get('SessionTime');

  const outDir = resolve(args.outDir ?? join(dirname(path), `${basename(path, '.ibt')}.extract`));
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'session.yaml'), yaml);

  const samples = createWriteStream(join(outDir, 'samples.csv'));
  const changes = createWriteStream(join(outDir, 'changes.csv'));
  const write = async (stream, text) => {
    if (!stream.write(text)) await once(stream, 'drain');
  };
  await write(samples, `record,${sampled.map((v) => v.name).join(',')}\n`);
  await write(changes, 'record,SessionTime,variable,from,to\n');

  const step = Math.max(1, Math.round(header.tickRate / Math.min(args.hz, header.tickRate)));
  const prev = new Map();
  let sampleRows = 0;
  let changeRows = 0;
  let first = null;
  let last = null;
  const sessionNums = new Set();

  for (let start = 0; start < records; start += args.chunk) {
    const n = Math.min(args.chunk, records - start);
    const chunk = await readAt(fh, header.bufOffset + start * header.bufLen, n * header.bufLen);
    const got = Math.floor(chunk.length / header.bufLen);
    let samplesText = '';
    let changesText = '';
    for (let r = 0; r < got; r++) {
      const idx = start + r;
      const rec = new DataView(chunk.buffer, chunk.byteOffset + r * header.bufLen, header.bufLen);
      const t = timeVar ? readValue(rec, timeVar) : null;
      if (first === null) first = t;
      last = t;

      for (const v of watched) {
        const val = readValue(rec, v);
        if (v.name === 'SessionNum') sessionNums.add(val);
        if (!prev.has(v.name) || prev.get(v.name) !== val) {
          changesText += `${idx},${fmt(t, T.double)},${v.name},${prev.has(v.name) ? fmt(prev.get(v.name), v.type) : ''},${fmt(val, v.type)}\n`;
          changeRows++;
          prev.set(v.name, val);
        }
      }
      if (idx % step === 0 || idx === records - 1) {
        samplesText += `${idx},${sampled.map((v) => fmt(readValue(rec, v), v.type)).join(',')}\n`;
        sampleRows++;
      }
    }
    await write(samples, samplesText);
    await write(changes, changesText);
    if (got < n) break;
  }
  samples.end();
  changes.end();
  await Promise.all([once(samples, 'finish'), once(changes, 'finish')]);

  const drivers = parseDrivers(yaml);
  const byCar = new Map();
  for (const d of drivers) byCar.set(d.carIdx, (byCar.get(d.carIdx) ?? 0) + 1);
  const summary = {
    file: basename(path),
    sizeBytes: size,
    format: {
      version: header.version,
      tickRate: header.tickRate,
      variables: header.numVars,
      recordBytes: header.bufLen,
      sessionInfoUpdate: header.sessionInfoUpdate,
      sessionInfoBytes: header.sessionInfoLen,
    },
    recording: {
      startedAt: header.startDate ? new Date(header.startDate * 1000).toISOString() : null,
      records,
      recordsAvailableInFile: available,
      headerRecordCount: header.recordCount,
      headerLapCount: header.lapCount,
      sessionTimeFirst: first,
      sessionTimeLast: last,
      durationSeconds: records / header.tickRate,
      sessionNums: [...sessionNums],
    },
    session: {
      sessionId: rootField(yaml, 'SessionID'),
      subSessionId: rootField(yaml, 'SubSessionID'),
      trackName: rootField(yaml, 'TrackName'),
      driverUserId: rootField(yaml, 'DriverUserID'),
      driverCarIdx: rootField(yaml, 'DriverCarIdx'),
    },
    drivers,
    // A team car listed once per team driver would appear here.
    carIdxWithMultipleEntries: [...byCar]
      .filter(([, c]) => c > 1)
      .map(([carIdx, count]) => ({ carIdx, count })),
    output: {
      sampleRows,
      sampleHz: header.tickRate / step,
      changeRows,
      sampledVars: sampled.map((v) => v.name),
      watchedVars: watched.map((v) => v.name),
    },
  };
  await writeFile(join(outDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  await fh.close();

  console.log(
    `ibt-extract: ${basename(path)} (${(size / 1e6).toFixed(1)} MB, ${records} records, ${(records / header.tickRate / 60).toFixed(1)} min)`,
  );
  console.log(
    `  drivers in YAML: ${drivers.length}; car_idx with several entries: ${summary.carIdxWithMultipleEntries.length}`,
  );
  console.log(
    `  ${sampleRows} sample rows at ${summary.output.sampleHz} Hz, ${changeRows} change rows`,
  );
  console.log(`  wrote ${outDir}`);
}

main().catch((e) => fail(e?.stack ?? String(e)));
