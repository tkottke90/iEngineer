import {
  AGGREGATION_DOCS,
  ALL_ALIASES,
  AXIS_DOCS,
  CHART_ARGUMENTS,
  CHART_NOTES,
  CONCEPTS,
  DIMENSION_DOCS,
  EXPLORE_SOURCE_DOCS,
  MARKER_DOCS,
  OVERLAY_UTILITIES,
  QUERY_OPTION_DOCS,
  TEAMMATES,
  conceptAnchor,
  fieldAnchor,
  overlayFieldGroups,
  sourceAnchor,
  type ExploreCatalogue,
  type ExploreFieldDoc,
  type ExploreQuery,
  type ExploreSource,
  type ExploreSourceDoc,
  type PartDoc,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { INPUT } from '@/components/camera/camera-controls';
import { exploreApi } from '@/services/explore.service';
import { cn } from '@/utilities/cn';
import { DataExplorerLayout } from './data-explorer-layout';
import { encodeQuery } from './explore-query.utils';

const CELL = 'border-b border-border px-3 py-2 align-top';
/** `--tab` makes the title's tab blue: the green one means online or connected elsewhere. */
const PANEL = 'ht-plate flex flex-col gap-3 p-4 [--tab:var(--color-info-500)]';
const H2 = 'mt-0 mb-3 text-xs font-semibold tracking-widest text-text-muted uppercase';
const OVERLAY_GROUPS = overlayFieldGroups();
const CHARTS = OVERLAY_UTILITIES.filter((u) => u.group === 'charts');

/** Whether any of the texts holds the search, ignoring case; an empty search matches everything. */
const matches = (search: string, ...texts: (string | undefined)[]) =>
  !search || texts.some((t) => t?.toLowerCase().includes(search));

/** "Try it": the field's query in the explorer, with its first aggregation (or avg). */
function tryHref(
  source: ExploreSourceDoc,
  field: ExploreFieldDoc,
  aggregations: readonly string[] | undefined,
) {
  const query: ExploreQuery = {
    source: source.name as ExploreSource,
    field: field.name,
    aggregation: (aggregations?.[0] ?? 'avg') as ExploreQuery['aggregation'],
    sessions: [],
    filter: {},
    window: { kind: 'all' },
    groupBy: [],
  };
  return `/data-explorer?q=${encodeURIComponent(encodeQuery(query))}`;
}

/**
 * `/data-explorer/reference` (Docs/Specs/data-reference.md §2): what every source, field and query part means, the
 * concepts behind the numbers, and the overlay template fields. All from the catalogue in `@iracing-engineer/types`;
 * the aggregations each field offers come from the server's catalogue. Every entry has an anchor other pages link to.
 */
export function ReferencePage() {
  const search = useSignal('');
  const catalogue = useSignal<ExploreCatalogue | null>(null);
  const settled = useSignal(false);

  useEffect(() => {
    exploreApi
      .catalogue()
      .then((c) => (catalogue.value = c))
      .catch(() => {})
      .finally(() => (settled.value = true));
  }, [catalogue, settled]);

  // A link to an entry: scroll to it once the page has its rows. An unknown anchor leaves the page at the top.
  useEffect(() => {
    if (!settled.value) return;
    const id = decodeURIComponent(location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, [settled.value]);

  const q = search.value.trim().toLowerCase();
  const aggregationsOf = (source: string, field: string) =>
    catalogue.value?.sources.find((s) => s.name === source)?.fields.find((f) => f.name === field)
      ?.aggregations;

  const sources = EXPLORE_SOURCE_DOCS.map((s) => {
    // Matching fields narrow the source; a source matched only by its own words shows all of them.
    const hits = s.fields.filter((f) => matches(q, f.name, f.label, f.description, f.note));
    const fields =
      hits.length || !matches(q, s.name, s.label, s.description, s.written, s.kept)
        ? hits
        : s.fields;
    return { s, fields };
  }).filter((x) => x.fields.length > 0);
  const parts = (docs: readonly PartDoc[]) =>
    docs.filter((d) => matches(q, d.name, d.label, d.description));
  const building = [
    { id: 'building-groups', title: 'Groups', docs: parts(DIMENSION_DOCS) },
    { id: 'building-axes', title: 'Axes', docs: parts(AXIS_DOCS) },
    {
      id: 'building-aggregations',
      title: 'Aggregations',
      docs: parts([...AGGREGATION_DOCS, ...QUERY_OPTION_DOCS]),
    },
    { id: 'building-layers', title: 'Layers', docs: parts(MARKER_DOCS) },
  ].filter((b) => b.docs.length > 0);
  const concepts = CONCEPTS.filter((c) => matches(q, c.id, c.title, ...c.body));
  const aliasesHit = matches(q, 'alias', TEAMMATES, ...ALL_ALIASES);
  const overlays = OVERLAY_GROUPS.map((g) => {
    const hits = g.fields.filter((f) => matches(q, g.name, f.path, f.description));
    // The metrics group carries the aliases, so an alias search keeps it.
    return {
      ...g,
      fields: hits.length === 0 && g.name === 'metrics' && aliasesHit ? g.fields : hits,
    };
  }).filter((g) => g.fields.length > 0);
  // The section is short, so a match anywhere in it keeps all of it.
  const showCharts = matches(
    q,
    'overlay charts',
    ...CHARTS.flatMap((c) => [c.name, c.description]),
    ...CHART_ARGUMENTS.flatMap((a) => [a.name, a.description]),
    ...CHART_NOTES,
  );
  const empty =
    !sources.length && !building.length && !concepts.length && !overlays.length && !showCharts;

  const index = (
    <nav aria-label="Reference index" class="flex flex-col gap-3 text-sm">
      <IndexGroup title="Sources" links={sources.map(({ s }) => [sourceAnchor(s.name), s.label])} />
      <IndexGroup title="Building a query" links={building.map((b) => [b.id, b.title])} />
      <IndexGroup title="Concepts" links={concepts.map((c) => [conceptAnchor(c.id), c.title])} />
      <IndexGroup
        title="Overlay charts"
        links={showCharts ? CHARTS.map((c) => [`chart-${c.name}`, c.name]) : []}
      />
      <IndexGroup
        title="Overlay fields"
        links={overlays.map((g) => [`overlay-${g.name}`, g.name])}
      />
    </nav>
  );

  return (
    <DataExplorerLayout page="reference">
      <div class="flex flex-col gap-4">
        <input
          type="search"
          aria-label="Search the reference"
          placeholder="Search fields and concepts"
          class={cn(INPUT, 'max-w-md')}
          value={search.value}
          onInput={(e) => (search.value = e.currentTarget.value)}
        />
        {empty ? (
          <p class="text-sm text-text-muted">Nothing matches '{search.value.trim()}'</p>
        ) : (
          <div class="grid gap-6 md:grid-cols-[14rem_1fr]">
            <div class="md:sticky md:top-4 md:max-h-[calc(100vh-2rem)] md:self-start md:overflow-y-auto">
              <div class={PANEL}>{index}</div>
            </div>
            <div class="flex min-w-0 flex-col gap-8">
              {sources.length > 0 && (
                <section aria-labelledby="sources-title">
                  <h2 id="sources-title" class={H2}>
                    Sources
                  </h2>
                  <div class="flex flex-col gap-6">
                    {sources.map(({ s, fields }) => (
                      <SourceSection
                        key={s.name}
                        source={s}
                        fields={fields}
                        aggregationsOf={aggregationsOf}
                      />
                    ))}
                  </div>
                </section>
              )}
              {building.length > 0 && (
                <section aria-labelledby="building-title">
                  <h2 id="building-title" class={H2}>
                    Building a query
                  </h2>
                  <div class="flex flex-col gap-4">
                    {building.map((b) => (
                      <div key={b.id} id={b.id} class={PANEL}>
                        <h3 class="ht-plate-title">{b.title}</h3>
                        <ul class="m-0 flex list-none flex-col gap-1 p-0 text-sm">
                          {b.docs.map((d) => (
                            <li key={d.name}>
                              <strong>{d.label}</strong>{' '}
                              <span class="text-text-muted">— {d.description}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </section>
              )}
              {concepts.length > 0 && (
                <section aria-labelledby="concepts-title">
                  <h2 id="concepts-title" class={H2}>
                    Concepts
                  </h2>
                  <div class="flex flex-col gap-4">
                    {concepts.map((c) => (
                      <article key={c.id} id={conceptAnchor(c.id)} class={PANEL}>
                        <h3 class="ht-plate-title">{c.title}</h3>
                        {c.body.map((p, i) => (
                          <p key={i} class="m-0 text-sm text-text-muted">
                            {p}
                          </p>
                        ))}
                      </article>
                    ))}
                  </div>
                </section>
              )}
              {showCharts && (
                <section aria-labelledby="overlay-charts">
                  <h2 id="overlay-charts" class={H2}>
                    Overlay charts
                  </h2>
                  <div class="flex flex-col gap-4">
                    {CHARTS.map((c) => (
                      <article key={c.name} id={`chart-${c.name}`} class={PANEL}>
                        <h3 class="ht-plate-title normal-case">{c.name}</h3>
                        <p class="m-0 text-sm text-text-muted">{c.description}</p>
                        <code class="block overflow-x-auto text-sm">{c.example}</code>
                      </article>
                    ))}
                    <div class={PANEL}>
                      <h3 class="ht-plate-title">Arguments</h3>
                      <ul class="m-0 flex list-none flex-col gap-1 p-0 text-sm">
                        {CHART_ARGUMENTS.map((a) => (
                          <li key={a.name}>
                            <code>{a.name}</code>{' '}
                            <span class="text-text-muted">— {a.description}</span>
                          </li>
                        ))}
                      </ul>
                      {CHART_NOTES.map((n) => (
                        <p key={n} class="m-0 text-sm text-text-muted">
                          {n}
                        </p>
                      ))}
                    </div>
                  </div>
                </section>
              )}
              {overlays.length > 0 && (
                <section aria-labelledby="overlay-fields" id="overlay-fields-section">
                  <h2 id="overlay-fields" class={H2}>
                    Overlay fields
                  </h2>
                  <div class="flex flex-col gap-4">
                    {overlays.map((g) => (
                      <div key={g.name} id={`overlay-${g.name}`} class={PANEL}>
                        <h3 class="ht-plate-title normal-case">{g.name}</h3>
                        <div class="overflow-x-auto">
                          <table class="w-full text-sm">
                            <tbody>
                              {g.fields.map((f) => (
                                <tr key={f.path}>
                                  <td class={cn(CELL, 'font-mono')}>{f.path}</td>
                                  <td class={CELL}>
                                    {f.type}
                                    {f.nullable ? ' · nullable' : ''}
                                  </td>
                                  <td class={cn(CELL, 'text-text-muted')}>
                                    {f.description}
                                    {f.example !== undefined && (
                                      <span class="ml-1 font-mono">e.g. {String(f.example)}</span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {g.name === 'metrics' && (
                          <p class="m-0 text-sm text-text-muted">
                            <code>metrics.&lt;slug&gt;.&lt;alias&gt;</code> reads a saved or
                            built-in metric for one car or driver:{' '}
                            {[...ALL_ALIASES, TEAMMATES].map((a, i) => (
                              <span key={a}>
                                {i > 0 && ' · '}
                                <code>{a}</code>
                              </span>
                            ))}
                            . A value metric gives <code>value</code>, a series <code>points</code>.
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>
        )}
      </div>
    </DataExplorerLayout>
  );
}

function IndexGroup({ title, links }: { title: string; links: [string, string][] }) {
  if (links.length === 0) return null;
  return (
    <div>
      <p class="m-0 mb-1 text-xs font-semibold tracking-widest text-text-muted uppercase">
        {title}
      </p>
      <ul class="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 md:flex-col">
        {links.map(([id, label]) => (
          <li key={id}>
            <a href={`#${id}`} class="hover:text-text">
              {label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SourceSection({
  source,
  fields,
  aggregationsOf,
}: {
  source: ExploreSourceDoc;
  fields: readonly ExploreFieldDoc[];
  aggregationsOf: (source: string, field: string) => readonly string[] | undefined;
}) {
  const aggs = (f: ExploreFieldDoc) => aggregationsOf(source.name, f.name)?.join(' · ') ?? '—';
  const data = (f: ExploreFieldDoc) => (f.carData ? 'car data' : 'field data');
  const tryIt = (f: ExploreFieldDoc) => (
    <a
      class="block w-fit text-xs text-text-muted underline hover:text-text"
      href={tryHref(source, f, aggregationsOf(source.name, f.name))}
    >
      Try it ↗
    </a>
  );
  return (
    <article id={sourceAnchor(source.name)} class={PANEL}>
      <h3 class="ht-plate-title">{source.label}</h3>
      <p class="m-0 text-sm">{source.description}</p>
      <p class="m-0 text-xs text-text-muted">
        {source.written}
        {source.kept && ` ${source.kept}`}
      </p>
      {/* A phone gets a card per field: the table's columns would sit off-screen. */}
      <ul class="m-0 flex list-none flex-col p-0 md:hidden" aria-label={`${source.label} fields`}>
        {fields.map((f) => (
          <li
            key={f.name}
            id={`${fieldAnchor(source.name, f.name)}-card`}
            class="flex flex-col gap-1 border-b border-border py-3 text-sm first:pt-0 last:border-b-0 last:pb-0"
          >
            <span class="font-semibold">
              {f.label} <code class="text-xs text-text-muted">{f.name}</code>
            </span>
            <span>{f.description}</span>
            {f.note && <span class="text-xs text-text-muted">{f.note}</span>}
            <span class="text-xs text-text-muted">
              {f.unit || 'no unit'} · {data(f)} · {aggs(f)}
            </span>
            {tryIt(f)}
          </li>
        ))}
      </ul>
      <div class="hidden overflow-x-auto md:block">
        <table class="w-full text-sm">
          <thead class="text-left text-xs tracking-widest text-text-muted uppercase">
            <tr>
              <th class={CELL} scope="col">
                Field
              </th>
              <th class={CELL} scope="col">
                Unit
              </th>
              <th class={CELL} scope="col">
                Aggregations
              </th>
              <th class={CELL} scope="col">
                Data
              </th>
              <th class={CELL} scope="col">
                Meaning
              </th>
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => (
              <tr key={f.name} id={fieldAnchor(source.name, f.name)}>
                <td class={CELL}>
                  {f.label}
                  <div class="font-mono text-xs text-text-muted">{f.name}</div>
                </td>
                <td class={CELL}>{f.unit || '—'}</td>
                <td class={cn(CELL, 'text-xs')}>{aggs(f)}</td>
                <td class={cn(CELL, 'text-xs')}>{data(f)}</td>
                <td class={CELL}>
                  {f.description}
                  {f.note && <div class="text-xs text-text-muted">{f.note}</div>}
                  {tryIt(f)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}
