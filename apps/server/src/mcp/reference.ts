import {
  AGGREGATION_DOCS,
  AXIS_DOCS,
  CHART_ARGUMENTS,
  CHART_NOTES,
  CONCEPTS,
  DIMENSION_DOCS,
  AGENT_EVENT_TYPES,
  EXPLORE_SOURCE_DOCS,
  LIVE_STRATEGY_FIELDS,
  overlayFieldGroups,
  OVERLAY_UTILITIES,
  QUERY_OPTION_DOCS,
  UTILITY_GROUPS,
  type AgentScope,
} from '@iracing-engineer/types';
import { AUTHORING_GUIDE } from './authoring.js';

export const REFERENCE_TOPICS = ['fields', 'concepts', 'explorer', 'authoring', 'live'] as const;
export type ReferenceTopic = (typeof REFERENCE_TOPICS)[number];

export const TOPIC_SUMMARIES: Record<ReferenceTopic, string> = {
  fields: 'Every value a template can read, with its meaning and type',
  concepts: 'The rules behind the numbers: no data vs 0, car data, stints and more',
  explorer: 'The sources and fields behind metrics',
  authoring: 'How to write an overlay: template syntax, filters, charts, the page script API',
  live: 'What get_live answers, the pit strategy values, events and webhooks',
};

/** `authoring` only makes sense to a token that can see overlays, `live` to one that can read the session. */
export function topicsFor(scopes: readonly AgentScope[]): ReferenceTopic[] {
  const overlays = scopes.includes('overlays:read') || scopes.includes('overlays:write');
  return REFERENCE_TOPICS.filter(
    (topic) =>
      (topic !== 'authoring' || overlays) && (topic !== 'live' || scopes.includes('live:read')),
  );
}

const part = (p: { name: string; label: string; description: string }) =>
  `- \`${p.name}\` (${p.label}): ${p.description}`;

function fields(): string {
  return [
    '# Template fields',
    '`[]` marks a list item. "or null" means the value can have no data.',
    ...overlayFieldGroups().flatMap((group) => [
      `## ${group.name}`,
      group.fields
        .map(
          (f) =>
            `- \`${f.path}\` (${f.type}${f.nullable ? ' or null' : ''}): ${f.description}` +
            (f.example === undefined ? '' : `. Example: ${JSON.stringify(f.example)}`),
        )
        .join('\n'),
    ]),
  ].join('\n\n');
}

function concepts(): string {
  return ['# Concepts', ...CONCEPTS.flatMap((c) => [`## ${c.title}`, ...c.body])].join('\n\n');
}

function explorer(): string {
  return [
    '# Metric sources',
    ...EXPLORE_SOURCE_DOCS.flatMap((source) => [
      `## ${source.name} (${source.label})`,
      `${source.description} Written: ${source.written}`,
      source.fields
        .map(
          (f) =>
            `${part(f)}${f.unit ? ` Unit: ${f.unit}.` : ''}${f.carData ? ' Car data.' : ''}` +
            (f.note ? ` ${f.note}` : ''),
        )
        .join('\n'),
    ]),
    '## Grouping',
    DIMENSION_DOCS.map(part).join('\n'),
    '## Axes',
    AXIS_DOCS.map(part).join('\n'),
    '## Aggregations',
    AGGREGATION_DOCS.map(part).join('\n'),
    '## Other options',
    QUERY_OPTION_DOCS.map(part).join('\n'),
  ].join('\n\n');
}

function authoring(): string {
  const utilities = UTILITY_GROUPS.flatMap(({ id, label }) => [
    `## ${label}`,
    OVERLAY_UTILITIES.filter((u) => u.group === id)
      .map((u) => `- \`${u.signature}\`: ${u.description} Example: \`${u.example}\``)
      .join('\n'),
  ]);
  return [
    AUTHORING_GUIDE,
    '# Template tools',
    ...utilities,
    '## Chart arguments',
    CHART_ARGUMENTS.map((a) => `- \`${a.name}\`: ${a.description}`).join('\n'),
    CHART_NOTES.join('\n\n'),
  ].join('\n\n');
}

function live(): string {
  return [
    '# Live data',
    '`get_live` reads the car your dashboard shows: the live schedule’s car if you have one, else your own.',
    '## Sections',
    [
      '- `session`: track, session type, time and laps left, field size.',
      '- `player`: the car, with `telemetry`, `laps` and `fuel`. The fields are those of the `fields` topic.',
      '- `nearby`: the cars just ahead and behind by overall position, nearest first.',
      '- `standings`: every car. `battles`: cars fighting each other.',
      '- `metrics`: the built-in metrics and your own, as templates read them.',
      '- `strategy`: pit advice, the pit menu and the last stop, for a car that sends car data.',
    ].join('\n'),
    'Every answer has `meta`: `ageMs` since the last data and `stale` when it is old. No data is null, never 0.',
    '## Strategy values',
    LIVE_STRATEGY_FIELDS.map((f) => `- \`${f.path}\`: ${f.description}.`).join('\n'),
    '## Events',
    'Each has `type`, `lap`, `sessionTime`, `carNumber`, `driver` and a `message`. `hero:*` is about your car. ' +
      'Without `types` you get `session:*` and `hero:*`.',
    AGENT_EVENT_TYPES.map((type) => `- \`${type}\``).join('\n'),
    '## Webhooks',
    '`set_event_webhook` has the server POST each event as JSON, with `id` and `sessionKey`, plus `session:started` ' +
      'and `session:ended`. A restart of the server can send `session:started` again. Check every request: ' +
      '`x-iengineer-signature` is `sha256=` and the hex HMAC-SHA256, keyed with your secret, of ' +
      '`<x-iengineer-timestamp>.<body>`. Refuse an old timestamp. Answer 2xx within 5 seconds; a failed delivery is ' +
      'tried twice more.',
  ].join('\n\n');
}

const RENDERERS: Record<ReferenceTopic, () => string> = {
  fields,
  concepts,
  explorer,
  authoring,
  live,
};

export const referenceText = (topic: ReferenceTopic): string => RENDERERS[topic]();
