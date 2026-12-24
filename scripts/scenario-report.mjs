#!/usr/bin/env node
/**
 * Reads a recording made with `npm run rec:session -- --full` and reports what an
 * incident (crash, tow, repair in the pits, rejoin) looked like in it, from the player's
 * own fields (direct) and from one car's CarIdx* entries alone (inferred), with how far
 * apart the two are (Docs/Specs/crash-telemetry-capture.md).
 *
 * Usage:
 *   node scripts/scenario-report.mjs <recording.jsonl> [options]
 *
 *   --car N           the car to analyse [the player's]
 *   --track-m M       the track length in metres [estimated from the player's Speed, else 5000]
 *   --ibt DIR         an `npm run ibt:extract` folder of the same run: its tow and repair
 *                     counting variables are reported next to the recording's
 *   --out DIR         where report.md and report.json go [<recording>.report]
 *   --fixture-out F   also write a trimmed copy of the recording to F, for
 *                     `npm run sim -- --fixture F`
 *   --around WHERE    the fixture's anchor: contact (the first incident-count rise), tow,
 *                     repair, or a number of seconds into the recording [contact]
 *   --before S        seconds of the fixture before the anchor [10]
 *   --after S         seconds of the fixture after the anchor [50]
 *   --keep-fields     the fixture keeps only the fields the server decodes (scripts/lib/app-fields.mjs, less its bulky arrays)
 *   --anonymise       the fixture has the driver's name and ids, and the client id, replaced
 *   --thin            the fixture drops entries where nothing changes (1 per second, full rate near a change)
 *   --labels-out F    write the fixture's phase times, read from the fixture itself, to F as JSON
 */
import { closeSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import {
  analyse,
  anonymiseRecording,
  ibtCountdowns,
  keepFields,
  readRecording,
  renderMarkdown,
  thinRecording,
  trimRecording,
} from './lib/scenario-analysis.mjs';
import { FIXTURE_FIELDS } from './lib/app-fields.mjs';

const argv = process.argv.slice(2);
const flags = new Map();
const SWITCHES = new Set(['keep-fields', 'thin', 'anonymise']);
let file = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '-h' || a === '--help') usage(0);
  if (a.startsWith('--') && SWITCHES.has(a.slice(2))) flags.set(a.slice(2), true);
  else if (a.startsWith('--')) {
    if (i + 1 >= argv.length) fail(`${a} needs a value`);
    flags.set(a.slice(2), argv[++i]);
  } else if (!file) file = a;
  else fail(`unexpected argument ${a}`);
}
if (!file) usage(1);

function fail(msg) {
  console.error(`scenario-report: ${msg}`);
  process.exit(1);
}
function usage(code) {
  console.error(
    'usage: node scripts/scenario-report.mjs <recording.jsonl> [--car N] [--track-m M] [--ibt DIR] [--out DIR] [--fixture-out FILE --around contact|tow|repair|SECONDS --before S --after S [--keep-fields] [--thin] [--anonymise] [--labels-out FILE]]',
  );
  process.exit(code);
}
/** In chunks: a long recording is larger than the one string readFileSync(…, 'utf8') can return. */
function readLines(path) {
  const fd = openSync(path, 'r');
  const buf = Buffer.alloc(1 << 24);
  const out = [];
  let rest = Buffer.alloc(0);
  try {
    for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0; ) {
      let chunk = Buffer.concat([rest, buf.subarray(0, n)]);
      for (let nl; (nl = chunk.indexOf(10)) >= 0; chunk = chunk.subarray(nl + 1)) {
        const line = chunk.toString('utf8', 0, nl);
        if (line.trim()) out.push(line);
      }
      rest = Buffer.from(chunk);
    }
  } finally {
    closeSync(fd);
  }
  if (rest.length && rest.toString('utf8').trim()) out.push(rest.toString('utf8'));
  return out;
}
const numFlag = (name, def) => {
  if (!flags.has(name)) return def;
  const v = Number(flags.get(name));
  if (!Number.isFinite(v)) fail(`--${name} must be a number`);
  return v;
};

const lines = readLines(file);
const recording = readRecording(lines);
const report = analyse(recording, {
  carIdx: flags.has('car') ? numFlag('car') : undefined,
  trackM: flags.has('track-m') ? numFlag('track-m') : undefined,
});

let markdown = renderMarkdown(report, `Scenario report: ${file}`);
if (flags.has('ibt')) {
  const ibt = ibtCountdowns(readFileSync(join(flags.get('ibt'), 'changes.csv'), 'utf8'));
  report.ibt = ibt;
  markdown += '\n## The .ibt, for the same counting variables\n\n';
  for (const [name, runs] of Object.entries(ibt)) {
    markdown += `**${name}**: ${runs.length ? '' : 'never above 0 (or not in the file).'}\n`;
    for (const r of runs)
      markdown += `- SessionTime ${r.start.toFixed(1)} s at ${r.startValue} to ${r.endValue} at ${r.end.toFixed(1)} s; counts down: ${r.countsDown ? 'yes' : 'no'}; rate ${r.perSecond === null ? '–' : r.perSecond.toFixed(3)} per second; smallest step ${r.minStep === null ? '–' : Number(r.minStep.toPrecision(6))}\n`;
    markdown += '\n';
  }
}

const outDir = resolve(flags.get('out') ?? `${file.replace(/\.jsonl$/, '')}.report`);
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'report.md'), markdown);
writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(markdown);
console.error(`scenario-report: wrote ${join(outDir, 'report.md')} and report.json`);

if (flags.has('fixture-out')) {
  const around = flags.get('around') ?? 'contact';
  const kinds = { contact: 'incident_rise', tow: 'tow_start', repair: 'repair_start' };
  let at;
  if (around in kinds) {
    at = report.anchors.find((a) => a.kind === kinds[around])?.time;
    if (at === undefined) fail(`no ${around} anchor in the recording to cut a fixture around`);
  } else {
    at = Number(around);
    if (!Number.isFinite(at)) fail('--around is contact, tow, repair or a number of seconds');
  }
  const before = numFlag('before', 10);
  const after = numFlag('after', 50);
  let trimmed = trimRecording(lines, Math.max(0, at - before), at + after);
  if (flags.has('keep-fields')) trimmed = keepFields(trimmed, FIXTURE_FIELDS);
  if (flags.has('thin')) trimmed = thinRecording(trimmed);
  if (flags.has('anonymise')) trimmed = anonymiseRecording(trimmed);
  writeFileSync(flags.get('fixture-out'), `${trimmed.map((l) => JSON.stringify(l)).join('\n')}\n`);
  if (flags.has('labels-out')) {
    // Read back from the fixture itself, so the times are in its own frame (seconds from its first entry).
    const own = analyse(readRecording(trimmed), {
      carIdx: report.carIdx,
      trackM: report.trackM,
      gapMinS: 5, // a thinned fixture has 2 s between quiet entries
    });
    const labels = {
      source: { recording: basename(file), fromS: Math.max(0, at - before), toS: at + after },
      durationS: own.durationS,
      anchors: own.anchors.map((a) => ({ ...a, time: Number(a.time.toFixed(2)) })),
      gaps: own.gaps.map((g) => ({ from: Number(g.from.toFixed(2)), to: Number(g.to.toFixed(2)) })),
    };
    writeFileSync(flags.get('labels-out'), `${JSON.stringify(labels, null, 2)}\n`);
  }
  console.error(
    `scenario-report: wrote ${trimmed.length} lines to ${flags.get('fixture-out')} (${before} s before, ${after} s after ${around} at ${at.toFixed(1)} s)`,
  );
}
