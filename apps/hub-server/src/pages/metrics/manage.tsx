import { useAction } from 'hono-preact';
import { useState } from 'preact/hooks';
import type { MetricActionResult } from '../../metrics/action.js';
import type { MetricDefinition, MetricRow } from '../../metrics/types.js';
import { SOURCES, SOURCE_NAMES } from '../../metrics/whitelist.js';
import { serverActions, serverLoaders } from './manage.server.js';

type Tri = 'default' | 'yes' | 'no' | 'any';

interface Form {
  id?: number;
  name: string;
  description: string;
  source: MetricDefinition['source'];
  field: string;
  aggregation: MetricDefinition['aggregation'];
  p: string;
  windowKind: 'all' | 'lastN' | 'lastStint';
  n: string;
  carClass: string;
  stint: string;
  validForPace: Tri;
  validForFuel: Tri;
  shape: 'value' | 'series';
  groupBy: 'lap' | 'stint';
  rolling: string;
  limit: string;
  exposed: boolean;
  slug: string;
}

const blank = (): Form => ({
  name: '',
  description: '',
  source: 'laps',
  field: 'lap_time',
  aggregation: 'avg',
  p: '0.5',
  windowKind: 'all',
  n: '5',
  carClass: '',
  stint: '',
  validForPace: 'default',
  validForFuel: 'any',
  shape: 'value',
  groupBy: 'lap',
  rolling: '',
  limit: '',
  exposed: false,
  slug: '',
});

const tri = (v: boolean | null | undefined): Tri =>
  v === undefined ? 'default' : v === null ? 'any' : v ? 'yes' : 'no';

function fromRow(m: MetricRow): Form {
  const d = m.definition;
  return {
    id: m.id,
    name: m.name,
    description: m.description ?? '',
    source: d.source,
    field: d.field,
    aggregation: d.aggregation,
    p: String(d.p ?? 0.5),
    windowKind: d.window.kind,
    n: String(d.window.kind === 'lastN' ? d.window.n : 5),
    carClass: d.filter.carClass != null ? String(d.filter.carClass) : '',
    stint: d.filter.stint != null ? String(d.filter.stint) : '',
    validForPace: tri(d.filter.validForPace),
    validForFuel: d.filter.validForFuel === undefined ? 'any' : tri(d.filter.validForFuel),
    shape: d.shape ?? 'value',
    groupBy: d.groupBy ?? 'lap',
    rolling: d.rolling != null ? String(d.rolling) : '',
    limit: d.limit != null ? String(d.limit) : '',
    exposed: m.exposed,
    slug: m.slug ?? '',
  };
}

/** The wire definition. Anything the form leaves out is left out here too; the server validates. */
function toDefinition(f: Form): unknown {
  const filter: Record<string, unknown> = {};
  if (f.carClass !== '') filter.carClass = Number(f.carClass);
  if (f.stint !== '') filter.stint = f.stint === 'last' ? 'last' : Number(f.stint);
  const t = (v: Tri) => (v === 'yes' ? true : v === 'no' ? false : null);
  if (f.validForPace !== 'default') filter.validForPace = t(f.validForPace);
  if (f.validForFuel !== 'any') filter.validForFuel = t(f.validForFuel);
  return {
    source: f.source,
    field: f.field,
    aggregation: f.aggregation,
    ...(f.aggregation === 'percentile' ? { p: Number(f.p) } : {}),
    filter,
    window: f.windowKind === 'lastN' ? { kind: 'lastN', n: Number(f.n) } : { kind: f.windowKind },
    ...(f.shape === 'series'
      ? {
          shape: 'series',
          groupBy: f.groupBy,
          ...(f.groupBy === 'lap' && f.rolling !== '' ? { rolling: Number(f.rolling) } : {}),
          ...(f.limit !== '' ? { limit: Number(f.limit) } : {}),
        }
      : {}),
  };
}

function unwrap<T>(
  r: { ok: true; data: unknown } | { ok: false; error: Error },
): MetricActionResult<T> {
  if (!r.ok) return { ok: false, code: 'request', error: r.error.message, errors: {} };
  return (
    (r.data as MetricActionResult<T> | undefined) ?? {
      ok: false,
      code: 'request',
      error: 'Empty response',
      errors: {},
    }
  );
}

function Fields({
  form,
  set,
  errors,
  disabled,
}: {
  form: Form;
  set: (patch: Partial<Form>) => void;
  errors: Record<string, string>;
  disabled: boolean;
}) {
  const spec = SOURCES[form.source];
  const field = spec.fields[form.field];
  const err = (path: string) => errors[`definition.${path}`] ?? errors[path];
  const Err = ({ path }: { path: string }) =>
    err(path) ? (
      <span class="note" role="alert" style="color: var(--bad, #d33)">
        {err(path)}
      </span>
    ) : null;
  const triSelect = (key: 'validForPace' | 'validForFuel', label: string) =>
    spec.filters.includes(key) && (
      <label>
        {label}
        <select
          disabled={disabled}
          value={form[key]}
          onChange={(e) => set({ [key]: (e.target as HTMLSelectElement).value as Tri })}
        >
          {key === 'validForPace' && <option value="default">Yes (default for lap time)</option>}
          <option value="any">Ignore</option>
          <option value="yes">Only valid</option>
          <option value="no">Only invalid</option>
        </select>
        <Err path={`filter.${key}`} />
      </label>
    );
  return (
    <>
      <label>
        Name
        <input
          disabled={disabled}
          value={form.name}
          onInput={(e) => set({ name: (e.target as HTMLInputElement).value })}
        />
        <Err path="name" />
      </label>
      <label>
        Description
        <input
          disabled={disabled}
          value={form.description}
          onInput={(e) => set({ description: (e.target as HTMLInputElement).value })}
        />
        <Err path="description" />
      </label>
      <label>
        Data source
        <select
          disabled={disabled}
          value={form.source}
          onChange={(e) => {
            const source = (e.target as HTMLSelectElement).value as Form['source'];
            set({
              source,
              field: Object.keys(SOURCES[source].fields)[0],
              windowKind: 'all',
              stint: '',
            });
          }}
        >
          {SOURCE_NAMES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <Err path="source" />
      </label>
      <label>
        Field
        <select
          disabled={disabled}
          value={form.field}
          onChange={(e) => set({ field: (e.target as HTMLSelectElement).value })}
        >
          {Object.keys(spec.fields).map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
        <Err path="field" />
      </label>
      <label>
        Aggregation
        <select
          disabled={disabled}
          value={form.aggregation}
          onChange={(e) =>
            set({ aggregation: (e.target as HTMLSelectElement).value as Form['aggregation'] })
          }
        >
          {(field?.aggregations ?? []).map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <Err path="aggregation" />
      </label>
      {form.aggregation === 'percentile' && (
        <label>
          Percentile (0 to 1)
          <input
            disabled={disabled}
            type="number"
            step="0.05"
            min={0}
            max={1}
            value={form.p}
            onInput={(e) => set({ p: (e.target as HTMLInputElement).value })}
          />
          <Err path="p" />
        </label>
      )}
      {spec.seriesGroups.length > 0 && (
        <label>
          Shape
          <select
            disabled={disabled}
            value={form.shape}
            onChange={(e) => {
              const shape = (e.target as HTMLSelectElement).value as Form['shape'];
              set({
                shape,
                groupBy: spec.seriesGroups.includes(form.groupBy)
                  ? form.groupBy
                  : spec.seriesGroups[0],
              });
            }}
          >
            <option value="value">One value</option>
            <option value="series">A series (one point per lap or stint)</option>
          </select>
          <Err path="shape" />
        </label>
      )}
      {form.shape === 'series' && spec.seriesGroups.length > 0 && (
        <>
          <label>
            One point per
            <select
              disabled={disabled}
              value={form.groupBy}
              onChange={(e) =>
                set({ groupBy: (e.target as HTMLSelectElement).value as Form['groupBy'] })
              }
            >
              {spec.seriesGroups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <Err path="groupBy" />
          </label>
          {form.groupBy === 'lap' && (
            <label>
              Rolling over the last N laps (optional)
              <input
                disabled={disabled}
                type="number"
                min={2}
                max={50}
                value={form.rolling}
                placeholder="each lap on its own"
                onInput={(e) => set({ rolling: (e.target as HTMLInputElement).value })}
              />
              <Err path="rolling" />
            </label>
          )}
          <label>
            Newest points kept (optional, 60 by default)
            <input
              disabled={disabled}
              type="number"
              min={1}
              max={200}
              value={form.limit}
              onInput={(e) => set({ limit: (e.target as HTMLInputElement).value })}
            />
            <Err path="limit" />
          </label>
        </>
      )}
      <label>
        Window
        <select
          disabled={disabled}
          value={form.windowKind}
          onChange={(e) =>
            set({ windowKind: (e.target as HTMLSelectElement).value as Form['windowKind'] })
          }
        >
          <option value="all">Whole session</option>
          <option value="lastN">Last N rows</option>
          {spec.stintScoped && <option value="lastStint">Last stint</option>}
        </select>
        <Err path="window.kind" />
      </label>
      {form.windowKind === 'lastN' && (
        <label>
          N
          <input
            disabled={disabled}
            type="number"
            min={1}
            max={1000}
            value={form.n}
            onInput={(e) => set({ n: (e.target as HTMLInputElement).value })}
          />
          <Err path="window.n" />
        </label>
      )}
      {spec.filters.includes('carClass') && (
        <label>
          Class id (optional)
          <input
            disabled={disabled}
            type="number"
            min={0}
            value={form.carClass}
            onInput={(e) => set({ carClass: (e.target as HTMLInputElement).value })}
          />
          <Err path="filter.carClass" />
        </label>
      )}
      {spec.stintScoped && form.windowKind !== 'lastStint' && (
        <label>
          Stint (number or "last")
          <input
            disabled={disabled}
            value={form.stint}
            placeholder="all"
            onInput={(e) => set({ stint: (e.target as HTMLInputElement).value.trim() })}
          />
          <Err path="filter.stint" />
        </label>
      )}
      {triSelect('validForPace', 'Pace-valid laps')}
      {triSelect('validForFuel', 'Fuel-valid laps')}
      <label>
        <span>
          <input
            type="checkbox"
            disabled={disabled}
            checked={form.exposed}
            onChange={(e) => set({ exposed: (e.target as HTMLInputElement).checked })}
          />{' '}
          Offer to overlays
        </span>
        <span class="note">
          Overlays read it as <code>metrics.{form.slug || '…'}</code> for cars and drivers such as
          the leader or the car ahead. It cannot name a car or driver itself.
        </span>
        <Err path="exposed" />
      </label>
      {(form.exposed || form.slug !== '') && (
        <label>
          Overlay key (slug)
          <input
            disabled={disabled}
            value={form.slug}
            placeholder="from the name"
            onInput={(e) => set({ slug: (e.target as HTMLInputElement).value.trim() })}
          />
          <Err path="slug" />
        </label>
      )}
    </>
  );
}

const ManageView = serverLoaders.default.View(
  () => {
    const { ready, metrics } = serverLoaders.default.useData();
    const save = useAction(serverActions.saveMetric);
    const remove = useAction(serverActions.deleteMetric);
    const clone = useAction(serverActions.cloneMetric);
    const [form, setForm] = useState<Form>(blank());
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [error, setError] = useState<string | null>(null);
    const builtin = metrics.find((m) => m.id === form.id)?.builtin ?? false;
    const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

    const fail = (r: { error: string; errors: Record<string, string> }) => {
      setError(r.error);
      setErrors(r.errors);
    };

    return (
      <div class="overlays">
        <header class="topbar">
          <div class="topbar__brand">
            <img src="/assets/logo.svg" alt="" width={28} height={28} />
            <span>Manage metrics</span>
          </div>
          <a href="/metrics" class="note">
            ← Results
          </a>
        </header>
        {error && (
          <p class="banner banner--bad" role="alert">
            {error}
          </p>
        )}
        {!ready ? (
          <p class="banner banner--idle">Metrics are unavailable (is PostgreSQL up?).</p>
        ) : (
          <>
            <section class="card card--wide">
              <header class="card__header">
                <h2>{form.id ? (builtin ? 'Built-in metric' : 'Edit metric') : 'New metric'}</h2>
                {builtin && (
                  <span class="note">Built-in metrics are read-only. Clone one to change it.</span>
                )}
              </header>
              <form
                class="overlay-create"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  setErrors({});
                  const r = unwrap<MetricRow>(
                    await save.mutate({
                      id: form.id,
                      name: form.name,
                      description: form.description,
                      definition: toDefinition(form),
                      exposed: form.exposed,
                      slug: form.slug,
                    }),
                  );
                  if (r.ok) window.location.reload();
                  else fail(r);
                }}
              >
                <Fields form={form} set={set} errors={errors} disabled={builtin} />
                <button class="btn btn--active" type="submit" disabled={builtin || save.pending}>
                  {form.id ? 'Save changes' : 'Create metric'}
                </button>
                {form.id && (
                  <button
                    type="button"
                    class="btn"
                    onClick={() => {
                      setForm(blank());
                      setErrors({});
                    }}
                  >
                    New metric
                  </button>
                )}
              </form>
            </section>
            <section class="card card--wide">
              <header class="card__header">
                <h2>Metrics</h2>
              </header>
              <div class="table-wrap">
                <table class="laps overlay-table">
                  <thead>
                    <tr>
                      <th scope="col">Metric</th>
                      <th scope="col">Definition</th>
                      <th scope="col">
                        <span class="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {metrics.map((m) => (
                      <tr key={m.id}>
                        <td>
                          <strong>{m.name}</strong>
                          {m.builtin && <span class="note"> · built-in</span>}
                          {m.exposed && m.slug && (
                            <span class="note">
                              {' '}
                              · overlays: <code>metrics.{m.slug}</code>
                            </span>
                          )}
                          {m.description && <div class="note">{m.description}</div>}
                        </td>
                        <td>
                          <code>
                            {m.definition.aggregation}({m.definition.source}.{m.definition.field})
                          </code>
                          {m.definition.shape === 'series' && (
                            <span class="note">
                              {' '}
                              · series by {m.definition.groupBy}
                              {m.definition.rolling ? `, rolling ${m.definition.rolling}` : ''}
                            </span>
                          )}
                          <div class="note">
                            {m.definition.window.kind === 'lastN'
                              ? `last ${m.definition.window.n}`
                              : m.definition.window.kind === 'lastStint'
                                ? 'last stint'
                                : 'whole session'}
                          </div>
                        </td>
                        <td class="overlay-actions">
                          <button
                            type="button"
                            class="btn"
                            onClick={() => {
                              setForm(fromRow(m));
                              setErrors({});
                              setError(null);
                            }}
                          >
                            {m.builtin ? 'View' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            class="btn"
                            onClick={async () => {
                              const r = unwrap<MetricRow>(await clone.mutate({ id: m.id }));
                              if (r.ok) window.location.reload();
                              else fail(r);
                            }}
                          >
                            Clone
                          </button>
                          {!m.builtin && (
                            <button
                              type="button"
                              class="btn btn--danger"
                              onClick={async () => {
                                if (!window.confirm(`Delete metric "${m.name}"?`)) return;
                                const r = unwrap<true>(await remove.mutate({ id: m.id }));
                                if (r.ok) window.location.reload();
                                else fail(r);
                              }}
                            >
                              Delete
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    );
  },
  { fallback: <p class="empty">Loading…</p> },
);

export default function ManageMetricsPage() {
  return <ManageView />;
}
