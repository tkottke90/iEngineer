import { formatValue, parseBound } from './results/chart.utils';
import {
  AGGREGATION_DOCS,
  AXIS_DOCS,
  DIMENSION_DOCS,
  MARKER_DOCS,
  MARKER_KINDS,
  MAX_PICKS,
  QUERY_OPTION_DOCS,
  RELATIVE_PICKS,
  conceptAnchor,
  fieldAnchor,
  fieldDoc,
  sourceDoc,
  type PartDoc,
  type CarPick,
  type ExploreCatalogue,
  type ExploreFilter,
  type ExploreMarkerKind,
  type ExploreQuery,
  type ExploreSource,
} from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import type { SessionCar } from '@/services/explore.service';
import { INPUT } from '@/components/camera/camera-controls';
import { Field } from '@/components/dialog';
import { cn } from '@/utilities/cn';
import {
  axisName,
  filterName,
  flagsApply,
  markersApply,
  pointsAreLaps,
  referenceFits,
  type FlagsMode,
  GAPS_MODES,
  type GapsMode,
  LINE_WIDTHS,
  type LineWidth,
  type YRange,
  PICK_LABELS,
  groupsOf,
  humanize,
  prune,
  sessionNames,
  shapeOf,
  sourceOf,
  viewsFor,
  type ExploreView,
  type SessionSummary,
} from './explore-query.utils';

// One editor per pipeline stage. Each changes only its stage, then `prune` drops what the change no longer allows.

export interface EditorProps {
  query: ExploreQuery;
  catalogue: ExploreCatalogue;
  onChange: (query: ExploreQuery) => void;
  /** The query's session's cars, for picking specific ones; null with several sessions or until loaded. */
  cars?: readonly SessionCar[] | null;
}

const CHECK = 'flex items-center gap-2 text-sm text-text';

/** A one-line explanation under a control (Docs/Specs/data-reference.md §3). */
function Hint({ class: className, children }: { class?: string; children: ComponentChildren }) {
  return (
    <p class={cn('m-0 text-xs font-normal tracking-normal text-text-muted normal-case', className)}>
      {children}
    </p>
  );
}

/** A link to an entry on the Reference page: "More ↗", or an ⓘ named for what it explains. */
function RefLink({ anchor, label }: { anchor: string; label?: string }) {
  return (
    <a
      href={`/data-explorer/reference#${anchor}`}
      class="font-normal tracking-normal text-text-muted normal-case underline hover:text-text"
      aria-label={label}
      title={label}
    >
      {label ? 'ⓘ' : 'More ↗'}
    </a>
  );
}

const docOf = <N extends string>(docs: readonly PartDoc<N>[], name: string | undefined) =>
  docs.find((d) => d.name === name);

export function SourceEditor({ query, catalogue, onChange }: EditorProps) {
  const source = sourceOf(catalogue, query.source);
  const field = fieldDoc(query.source, query.field);
  return (
    <div class="flex flex-col gap-3">
      <Field label="Source">
        <select
          class={INPUT}
          value={query.source}
          onChange={(e) =>
            onChange(prune({ ...query, source: e.currentTarget.value as ExploreSource }, catalogue))
          }
        >
          {catalogue.sources.map((s) => (
            <option key={s.name} value={s.name}>
              {humanize(s.name)}
            </option>
          ))}
        </select>
        {sourceDoc(query.source) && <Hint>{sourceDoc(query.source)!.description}</Hint>}
      </Field>
      <Field label="Field">
        <select
          class={INPUT}
          value={query.field}
          onChange={(e) => onChange(prune({ ...query, field: e.currentTarget.value }, catalogue))}
        >
          {source?.fields.map((f) => (
            <option key={f.name} value={f.name}>
              {humanize(f.name)}
              {f.carData ? ' (your cars)' : ''}
            </option>
          ))}
        </select>
        {field && (
          <Hint>
            {[field.unit, field.description, field.carData ? 'car data' : '']
              .filter(Boolean)
              .join(' · ')}{' '}
            <RefLink anchor={fieldAnchor(query.source, query.field)} />
          </Hint>
        )}
      </Field>
    </div>
  );
}

export function SessionsEditor({
  query,
  catalogue,
  onChange,
  sessions,
}: EditorProps & { sessions: readonly SessionSummary[] }) {
  const max = catalogue.limits.maxSessions;
  const names = sessionNames(sessions);
  const toggle = (key: string, on: boolean) => {
    const next = on ? [...query.sessions, key] : query.sessions.filter((k) => k !== key);
    onChange(prune({ ...query, sessions: next }, catalogue));
  };
  return (
    <fieldset class="flex flex-col gap-2">
      <legend class="mb-1 text-xs font-semibold tracking-widest text-text-muted uppercase">
        Up to {max}; none is your newest
      </legend>
      {sessions.map((s) => {
        const checked = query.sessions.includes(s.sessionKey);
        return (
          <label key={s.sessionKey} class={CHECK}>
            <input
              type="checkbox"
              checked={checked}
              disabled={!checked && query.sessions.length >= max}
              onChange={(e) => toggle(s.sessionKey, e.currentTarget.checked)}
            />
            {names.get(s.sessionKey)}
          </label>
        );
      })}
    </fieldset>
  );
}

const TRI = [
  ['', 'Any'],
  ['true', 'Yes'],
  ['false', 'No'],
] as const;

/** A number from an input, or null when it is empty or not a number. */
const numberOrNull = (raw: string): number | null =>
  raw.trim() === '' || Number.isNaN(Number(raw)) ? null : Number(raw);

export function FilterEditor({ query, catalogue, onChange, cars = null }: EditorProps) {
  const source = sourceOf(catalogue, query.source);
  /** `undefined` takes the filter out; `null` is kept, as the server reads it ("any", not its default). */
  const set = (key: keyof ExploreFilter, value: unknown) => {
    const filter = { ...query.filter } as Record<string, unknown>;
    if (value === undefined) delete filter[key];
    else filter[key] = value;
    onChange(prune({ ...query, filter: filter as ExploreFilter }, catalogue));
  };
  const win = query.window;
  return (
    <div class="grid grid-cols-2 gap-3">
      {source?.filters.map((key) => {
        const value = query.filter[key];
        if (key === 'validForPace' || key === 'validForFuel') {
          return (
            <Field
              key={key}
              label={
                <span>
                  {filterName(key)}{' '}
                  <RefLink anchor={conceptAnchor('valid-laps')} label="Valid laps" />
                </span>
              }
            >
              <select
                class={INPUT}
                value={value === true ? 'true' : value === false ? 'false' : ''}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  // Pace defaults to valid laps on the server; Any is an explicit null.
                  set(key, v === '' ? (key === 'validForPace' ? null : undefined) : v === 'true');
                }}
              >
                {TRI.map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          );
        }
        if (key === 'cars')
          return (
            <CarsPicker key={key} query={query} cars={cars} onPick={(next) => set('cars', next)} />
          );
        if (key === 'driverId') {
          return (
            <Field key={key} label="driver id">
              <input
                class={INPUT}
                value={typeof value === 'string' ? value : ''}
                onChange={(e) => set(key, e.currentTarget.value.trim() || undefined)}
              />
            </Field>
          );
        }
        return (
          <Field key={key} label={filterName(key)}>
            <input
              class={INPUT}
              inputMode="numeric"
              value={typeof value === 'number' ? String(value) : ''}
              onChange={(e) => set(key, numberOrNull(e.currentTarget.value) ?? undefined)}
            />
          </Field>
        );
      })}
      <Field label="Window">
        <select
          class={INPUT}
          value={win.kind}
          onChange={(e) => {
            const kind = e.currentTarget.value;
            const window: ExploreQuery['window'] =
              kind === 'lastN' ? { kind, n: 5 } : kind === 'lastStint' ? { kind } : { kind: 'all' };
            onChange(prune({ ...query, window }, catalogue));
          }}
        >
          <option value="all">all</option>
          <option value="lastN">last N</option>
          {source?.stintWindow && <option value="lastStint">last stint</option>}
        </select>
      </Field>
      {win.kind === 'lastStint' && (
        <Hint class="col-span-2">
          The car's newest stint, open or not, from where it opened.{' '}
          <RefLink anchor={conceptAnchor('stints')} label="Stints" />
        </Hint>
      )}
      {win.kind === 'lastN' && (
        <Field label="N">
          <input
            class={INPUT}
            inputMode="numeric"
            value={String(win.n)}
            onChange={(e) => {
              const n = numberOrNull(e.currentTarget.value);
              if (n !== null && n >= 1)
                onChange({ ...query, window: { kind: 'lastN', n: Math.trunc(n) } });
            }}
          />
        </Field>
      )}
    </div>
  );
}

/**
 * Up to MAX_PICKS cars (Docs/Specs/live-session-charts.md §4): the relative picks first, worked out on every run, then
 * the session's cars by number. With several sessions only the relative picks make sense.
 */
function CarsPicker({
  query,
  cars,
  onPick,
}: {
  query: ExploreQuery;
  cars: readonly SessionCar[] | null;
  onPick: (picks: CarPick[] | undefined) => void;
}) {
  const picked = query.filter.cars ?? [];
  const toggle = (pick: CarPick, on: boolean) => {
    const next = on ? [...picked, pick] : picked.filter((p) => p !== pick);
    onPick(next.length > 0 ? next.slice(0, MAX_PICKS) : undefined);
  };
  const full = picked.length >= MAX_PICKS;
  const box = (pick: CarPick, label: string) => {
    const on = picked.includes(pick);
    return (
      <label key={String(pick)} class={CHECK}>
        <input
          type="checkbox"
          checked={on}
          disabled={!on && full}
          onChange={(e) => toggle(pick, e.currentTarget.checked)}
        />
        {label}
      </label>
    );
  };
  return (
    <fieldset class="col-span-2 flex flex-col gap-1.5">
      <legend class="mb-1 text-xs text-text-muted">
        Cars <RefLink anchor={conceptAnchor('picks')} label="Relative picks" />
      </legend>
      {RELATIVE_PICKS.map((p) => box(p, PICK_LABELS[p]))}
      {query.sessions.length > 1 ? (
        <p class="m-0 text-xs text-text-muted">Pick cars by number in a single session.</p>
      ) : (
        <div class="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
          {(cars ?? []).map((c) =>
            box(
              c.carIdx,
              [c.carNumber ? `#${c.carNumber}` : `Car ${c.carIdx}`, c.teamName, c.carClassName]
                .filter(Boolean)
                .join(' · '),
            ),
          )}
        </div>
      )}
    </fieldset>
  );
}

/** Markers on a car's lines, and a reference level for each line (Docs/Specs/live-session-charts.md §4). */
export function LayersEditor({ query, catalogue, onChange }: EditorProps) {
  const field = sourceOf(catalogue, query.source)?.fields.find((f) => f.name === query.field);
  const markersOk = markersApply(query);
  const marked = query.markers ?? [];
  const setMarker = (kind: ExploreMarkerKind, on: boolean) => {
    const next = on ? [...marked, kind] : marked.filter((k) => k !== kind);
    const q = { ...query };
    if (next.length > 0) q.markers = MARKER_KINDS.filter((k) => next.includes(k));
    else delete q.markers;
    onChange(prune(q, catalogue));
  };
  const setReference = (v: string) => {
    const q = { ...query };
    const aggregation = field?.aggregations.find((a) => a === v);
    if (aggregation)
      q.reference = aggregation === 'percentile' ? { aggregation, p: 0.9 } : { aggregation };
    else delete q.reference;
    onChange(prune(q, catalogue));
  };
  return (
    <div class="flex flex-col gap-3">
      <fieldset class="flex flex-col gap-1.5">
        <legend class="mb-1 text-xs text-text-muted">Markers</legend>
        {MARKER_KINDS.map((kind) => (
          <label key={kind} class={CHECK} title={docOf(MARKER_DOCS, kind)?.description}>
            <input
              type="checkbox"
              checked={marked.includes(kind)}
              disabled={!markersOk}
              onChange={(e) => setMarker(kind, e.currentTarget.checked)}
            />
            {MARKER_LABELS[kind]}
          </label>
        ))}
        {!markersOk && (
          <p class="m-0 text-xs text-text-muted">
            Markers need a car's lines along the lap or lap distance.
          </p>
        )}
      </fieldset>
      <Field label="Reference line">
        <select
          class={INPUT}
          value={query.reference?.aggregation ?? ''}
          onChange={(e) => setReference(e.currentTarget.value)}
        >
          <option value="">none</option>
          {(field?.aggregations ?? []).filter(referenceFits).map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}

const MARKER_LABELS: Record<ExploreMarkerKind, string> = {
  pits: 'Pit stops',
  stints: 'Stint starts',
  drivers: 'Driver changes',
};

export function GroupEditor({ query, catalogue, onChange }: EditorProps) {
  const source = sourceOf(catalogue, query.source);
  const comparing = query.sessions.length > 1;
  const used = groupsOf(query).length;
  const toggle = (d: (typeof query.groupBy)[number], on: boolean) => {
    const groupBy = on ? [...query.groupBy, d] : query.groupBy.filter((g) => g !== d);
    onChange(prune({ ...query, groupBy }, catalogue));
  };
  return (
    <fieldset class="flex flex-col gap-2">
      <legend class="mb-1 text-xs font-semibold tracking-widest text-text-muted uppercase">
        Up to {catalogue.limits.maxGroups}
        {comparing ? ', the session included' : ''}{' '}
        <RefLink anchor="building-groups" label="Groups" />
      </legend>
      {source?.dimensions.map((d) => {
        // Comparing sessions makes the session a group of its own: it is shown, and cannot be taken out.
        const locked = d === 'session' && comparing;
        const checked = locked || query.groupBy.includes(d);
        return (
          <label key={d} class={CHECK} title={docOf(DIMENSION_DOCS, d)?.description}>
            <input
              type="checkbox"
              checked={checked}
              disabled={locked || (!checked && used >= catalogue.limits.maxGroups)}
              onChange={(e) => toggle(d, e.currentTarget.checked)}
            />
            {d}
          </label>
        );
      })}
    </fieldset>
  );
}

export function AggregateEditor({ query, catalogue, onChange }: EditorProps) {
  const field = sourceOf(catalogue, query.source)?.fields.find((f) => f.name === query.field);
  const grouped = groupsOf(query).length > 0;
  const maxK = query.axis ? catalogue.limits.maxLines : catalogue.limits.maxRows;
  const options = [
    query.topK && 'topK',
    query.rolling && 'rolling',
    query.cumulative && 'cumulative',
  ];
  const optionHints = options
    .map((o) => docOf(QUERY_OPTION_DOCS, o || undefined)?.description)
    .filter(Boolean);
  // The top K still ranks lines by their aggregate over all their laps, so it keeps the choice live.
  const idle = pointsAreLaps(query) && !query.topK;
  return (
    <div class="grid grid-cols-2 gap-3">
      <Field label="Aggregation">
        <select
          class={INPUT}
          value={query.aggregation}
          disabled={idle}
          onChange={(e) =>
            onChange(
              prune(
                { ...query, aggregation: e.currentTarget.value as ExploreQuery['aggregation'] },
                catalogue,
              ),
            )
          }
        >
          {field?.aggregations.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </Field>
      {idle ? (
        <Hint class="col-span-2">
          Each point is a single lap, so there is nothing to aggregate. Change the axis or group, or
          add a rolling window.
        </Hint>
      ) : (
        docOf(AGGREGATION_DOCS, query.aggregation) && (
          <Hint class="col-span-2">{docOf(AGGREGATION_DOCS, query.aggregation)!.description}</Hint>
        )
      )}
      {query.aggregation === 'percentile' && !idle && (
        <Field label="Percentile (0 to 1)">
          <input
            class={INPUT}
            inputMode="decimal"
            value={String(query.p ?? '')}
            onChange={(e) => {
              const p = numberOrNull(e.currentTarget.value);
              if (p !== null && p >= 0 && p <= 1) onChange({ ...query, p });
            }}
          />
        </Field>
      )}
      {grouped && (
        <>
          <Field label={query.axis ? 'Lines' : 'Rows'}>
            <select
              class={INPUT}
              value={query.topK?.order ?? ''}
              onChange={(e) => {
                const order = e.currentTarget.value;
                const next = { ...query };
                if (order === 'asc' || order === 'desc')
                  next.topK = { k: query.topK?.k ?? 10, order };
                else delete next.topK;
                onChange(next);
              }}
            >
              <option value="">all</option>
              <option value="desc">highest</option>
              <option value="asc">lowest</option>
            </select>
          </Field>
          {query.topK && (
            <Field label={`K (1 to ${maxK})`}>
              <input
                class={INPUT}
                inputMode="numeric"
                value={String(query.topK.k)}
                onChange={(e) => {
                  const k = numberOrNull(e.currentTarget.value);
                  if (k !== null && k >= 1 && k <= maxK && query.topK) {
                    onChange({ ...query, topK: { ...query.topK, k: Math.trunc(k) } });
                  }
                }}
              />
            </Field>
          )}
        </>
      )}
      {query.axis && (
        <>
          <Field label="Rolling (laps)">
            <input
              class={INPUT}
              inputMode="numeric"
              placeholder="off"
              value={query.rolling ? String(query.rolling) : ''}
              onChange={(e) => {
                const n = numberOrNull(e.currentTarget.value);
                const next = { ...query };
                if (n !== null && n >= 2) {
                  next.rolling = Math.trunc(n);
                  delete next.cumulative;
                } else delete next.rolling;
                onChange(next);
              }}
            />
          </Field>
          <label class={cn(CHECK, 'self-end')}>
            <input
              type="checkbox"
              checked={Boolean(query.cumulative)}
              onChange={(e) => {
                const next = { ...query };
                if (e.currentTarget.checked) {
                  next.cumulative = true;
                  delete next.rolling;
                } else delete next.cumulative;
                onChange(next);
              }}
            />
            Running total
          </label>
        </>
      )}
      {optionHints.map((h) => (
        <Hint key={h} class="col-span-2">
          {h}
        </Hint>
      ))}
    </div>
  );
}

export function AxisEditor({ query, catalogue, onChange }: EditorProps) {
  const axes = sourceOf(catalogue, query.source)?.axes ?? [];
  const doc = docOf(AXIS_DOCS, query.axis);
  return (
    <Field label="Axis">
      <select
        class={INPUT}
        value={query.axis ?? ''}
        onChange={(e) => {
          const v = e.currentTarget.value;
          const next = { ...query };
          const axis = axes.find((a) => a === v);
          if (axis) next.axis = axis;
          else delete next.axis;
          onChange(prune(next, catalogue));
        }}
      >
        <option value="">none</option>
        {axes.map((a) => (
          <option key={a} value={a}>
            {axisName(a)}
          </option>
        ))}
      </select>
      {doc && (
        <Hint>
          {doc.description}
          {query.axis === 'lapDistance' && (
            <>
              {' '}
              <RefLink anchor={conceptAnchor('lap-distance')} label="Lap distance" />
            </>
          )}
        </Hint>
      )}
    </Field>
  );
}

export function ViewEditor({
  query,
  view,
  onView,
  flags = 'hide',
  onFlags,
  gaps = 'break',
  onGaps,
  lineWidth = 2,
  onLineWidth,
  yRange = null,
  autoY = null,
  field = '',
  onYRange,
}: {
  gaps?: GapsMode;
  onGaps?: (gaps: GapsMode) => void;
  lineWidth?: LineWidth;
  onLineWidth?: (width: LineWidth) => void;
  yRange?: YRange | null;
  /** The range auto draws, which manual starts from; null until there are lines. */
  autoY?: YRange | null;
  field?: string;
  onYRange?: (range: YRange | null) => void;
  query: ExploreQuery;
  view: ExploreView;
  onView: (view: ExploreView) => void;
  flags?: FlagsMode;
  onFlags?: (flags: FlagsMode) => void;
}) {
  return (
    <div class="flex flex-col gap-3">
      <div role="group" aria-label="Views" class="flex gap-2">
        {viewsFor(shapeOf(query)).map((v) => (
          <button
            key={v}
            type="button"
            class="ht-navkey cursor-pointer px-2.5 py-1 text-xs"
            aria-pressed={v === view}
            onClick={() => onView(v)}
          >
            {v}
          </button>
        ))}
      </div>
      {onGaps && view === 'lines' && (
        <div role="group" aria-label="No data" class="flex items-center gap-2">
          <span class="text-xs text-text-muted">No data</span>
          {GAPS_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              class="ht-navkey cursor-pointer px-2.5 py-1 text-xs"
              aria-pressed={gaps === mode}
              onClick={() => onGaps(mode)}
            >
              {mode}
            </button>
          ))}
        </div>
      )}
      {onLineWidth && view === 'lines' && (
        <div role="group" aria-label="Line width" class="flex items-center gap-2">
          <span class="text-xs text-text-muted">Line width</span>
          {LINE_WIDTHS.map((w) => (
            <button
              key={w}
              type="button"
              class="ht-navkey cursor-pointer px-2.5 py-1 text-xs"
              aria-pressed={lineWidth === w}
              onClick={() => onLineWidth(w)}
            >
              {w}
            </button>
          ))}
        </div>
      )}
      {onYRange && view === 'lines' && (autoY || yRange) && (
        <ScaleControl field={field} range={yRange} autoY={autoY} onChange={onYRange} />
      )}
      {onFlags && flagsApply(query) && (
        <div role="group" aria-label="Flagged laps" class="flex items-center gap-2">
          <span class="text-xs text-text-muted">Flagged laps</span>
          {(['hide', 'hollow'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              class="ht-navkey cursor-pointer px-2.5 py-1 text-xs"
              aria-pressed={flags === mode}
              onClick={() => onFlags(mode)}
            >
              {mode}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The y axis: fitted to the values, or a bottom and top set by hand, starting from what auto draws. */
function ScaleControl({
  field,
  range,
  autoY,
  onChange,
}: {
  field: string;
  range: YRange | null;
  autoY: YRange | null;
  onChange: (range: YRange | null) => void;
}) {
  // Rounded outwards, so the starting range still holds every value.
  const start = (): YRange =>
    autoY ? [Math.floor(autoY[0] * 1000) / 1000, Math.ceil(autoY[1] * 1000) / 1000] : [0, 1];
  const bound = (end: 0 | 1, label: string) => (
    <Field label={label}>
      <input
        class={INPUT}
        value={formatValue(field, range![end])}
        onChange={(e) => {
          const next: YRange = [range![0], range![1]];
          const typed = parseBound(e.currentTarget.value);
          if (typed !== null) next[end] = typed;
          if (typed !== null && next[0] < next[1]) onChange(next);
          // Not a number, or a bottom above the top: the box goes back to what is drawn.
          else e.currentTarget.value = formatValue(field, range![end]);
        }}
      />
    </Field>
  );
  return (
    <div class="flex flex-col gap-2">
      <div role="group" aria-label="Y scale" class="flex items-center gap-2">
        <span class="text-xs text-text-muted">Y scale</span>
        {(['auto', 'manual'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            class="ht-navkey cursor-pointer px-2.5 py-1 text-xs"
            aria-pressed={(mode === 'manual') === (range !== null)}
            onClick={() => {
              if (mode === 'auto') onChange(null);
              else if (!range) onChange(start());
            }}
          >
            {mode}
          </button>
        ))}
      </div>
      {range && (
        <div class="grid grid-cols-2 gap-3">
          {bound(0, 'Min')}
          {bound(1, 'Max')}
        </div>
      )}
    </div>
  );
}
