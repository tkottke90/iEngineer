import { useEffect, useState } from 'preact/hooks';
import { CAR_ALIASES, DRIVER_ALIASES, TEAMMATES } from '../metrics/aliases.js';

interface Props {
  onInsert: (text: string) => void;
}

interface Exposed {
  slug: string;
  name: string;
  series: boolean;
  /** `telemetry_samples` has no car, so only the player/current driver apply. */
  playerOnly: boolean;
}

const PLAYER_ONLY = ['player', 'current'];

function show(entry: unknown, series: boolean): string {
  if (entry === undefined) return '';
  const e = entry as { status?: string; value?: number | null; points?: unknown[] } | null;
  if (!e) return '—';
  if (series) return `${e.points?.length ?? 0} pts`;
  return typeof e.value === 'number'
    ? String(Math.round(e.value * 1000) / 1000)
    : (e.status ?? '—');
}

/** Skeleton for a comparison that never prints a number for missing data. */
function compareSnippet(slug: string): string {
  const a = `metrics.${slug}.player.value`;
  const b = `metrics.${slug}.ahead.value`;
  return `{% if ${a} is number and ${b} is number %}{{ (${a} - ${b}) | round(3) }}{% else %}—{% endif %}`;
}

/**
 * The metrics offered to overlays (those with "expose to overlays" on), each
 * with its aliases and the live value. Clicking inserts the tree path.
 */
export function MetricsPanel({ onInsert }: Props) {
  const [list, setList] = useState<Exposed[] | null>(null);
  const [data, setData] = useState<Record<string, Record<string, unknown>>>({});

  useEffect(() => {
    let stop = false;
    let version = '';
    void (async () => {
      try {
        const res = await fetch('/api/metrics', { cache: 'no-store' });
        const body = (await res.json()) as {
          metrics: {
            slug: string | null;
            name: string;
            exposed: boolean;
            definition: { shape?: string; source: string };
          }[];
        };
        if (!stop)
          setList(
            body.metrics
              .filter((m) => m.exposed && m.slug)
              .map((m) => ({
                slug: m.slug as string,
                name: m.name,
                series: m.definition.shape === 'series',
                playerOnly: m.definition.source === 'telemetry_samples',
              })),
          );
      } catch {
        if (!stop) setList([]);
      }
    })();
    const load = async () => {
      try {
        const res = await fetch(`/o/_data?since=${version}`, { cache: 'no-store' });
        if (res.status === 200) {
          const body = await res.json();
          version = String(body.dataVersion);
          if (!stop) setData(body.data?.metrics ?? {});
        }
      } catch {
        // Hub unreachable: keep the last values.
      }
      if (!stop) setTimeout(load, 2000);
    };
    void load();
    return () => {
      stop = true;
    };
  }, []);

  if (list === null) return <p class="empty">Loading metrics…</p>;
  if (list.length === 0) {
    return (
      <p class="empty">
        No metric is exposed. Turn on “Expose to overlays” on a metric in{' '}
        <a href="/metrics">Metrics</a>.
      </p>
    );
  }
  return (
    <div class="fields">
      {list.map((m) => {
        const aliases = m.playerOnly ? PLAYER_ONLY : [...CAR_ALIASES, ...DRIVER_ALIASES];
        return (
          <section key={m.slug}>
            <h4>
              {m.name} <code>{m.slug}</code> {m.series ? <small>series</small> : null}
            </h4>
            <ul>
              {aliases.map((a) => (
                <li key={a}>
                  <button
                    type="button"
                    class="btn"
                    onClick={() =>
                      onInsert(`{{ metrics.${m.slug}.${a}.${m.series ? 'points' : 'value'} }}`)
                    }
                  >
                    {a}
                  </button>{' '}
                  <span>{show(data[m.slug]?.[a], m.series)}</span>
                </li>
              ))}
              {m.playerOnly ? null : (
                <li>
                  <button
                    type="button"
                    class="btn"
                    onClick={() =>
                      onInsert(
                        `{% for t in metrics.${m.slug}.${TEAMMATES} %}{{ t.driver.name }}: {{ t.${m.series ? 'points' : 'value'} }}\n{% endfor %}`,
                      )
                    }
                  >
                    {TEAMMATES}
                  </button>
                </li>
              )}
            </ul>
            {m.series ? null : (
              <button type="button" class="btn" onClick={() => onInsert(compareSnippet(m.slug))}>
                Insert comparison
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
