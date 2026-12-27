import {
  AGGREGATION_DOCS,
  AXIS_DOCS,
  CHART_ARGUMENTS,
  CHART_NOTES,
  CONCEPTS,
  DIMENSION_DOCS,
  EXPLORE_SOURCE_DOCS,
  overlayFieldGroups,
  OVERLAY_UTILITIES,
  QUERY_OPTION_DOCS,
  UTILITY_GROUPS,
  type AgentScope,
} from '@iracing-engineer/types';
import { AUTHORING_GUIDE } from './authoring.js';

export const REFERENCE_TOPICS = ['fields', 'concepts', 'explorer', 'authoring'] as const;
export type ReferenceTopic = (typeof REFERENCE_TOPICS)[number];

export const TOPIC_SUMMARIES: Record<ReferenceTopic, string> = {
  fields: 'Every value a template can read, with its meaning and type',
  concepts: 'The rules behind the numbers: no data vs 0, car data, stints and more',
  explorer: 'The sources and fields behind metrics',
  authoring: 'How to write an overlay: template syntax, filters, charts, the page script API',
};

/** `authoring` only makes sense to a token that can see overlays. */
export function topicsFor(scopes: readonly AgentScope[]): ReferenceTopic[] {
  const overlays = scopes.includes('overlays:read') || scopes.includes('overlays:write');
  return REFERENCE_TOPICS.filter((topic) => topic !== 'authoring' || overlays);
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

const RENDERERS: Record<ReferenceTopic, () => string> = { fields, concepts, explorer, authoring };

export const referenceText = (topic: ReferenceTopic): string => RENDERERS[topic]();
