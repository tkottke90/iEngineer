// Draws one overlay chart for one request (Docs/Specs/overlay-charts.md). The data is read when the image is asked
// for, not from the overlay metrics snapshot, which is still empty when a page first loads.
import type { NamespacedLogger } from '@tkottke90/logger';
import type { DriverView } from '@iracing-engineer/types';
import type {
  MetricDefinition,
  MetricResult,
  MetricSeriesResult,
  MetricTarget,
} from '../../../types/metrics.js';
import type { CarRestriction } from '../../../utils/metrics-query.utils.js';
import { ALL_ALIASES, resolveTargets, type Alias, type AliasTarget } from '../metrics/aliases.js';
import type { ExposedMetric } from '../metrics/types.js';
import { SAMPLE_NAMES, SAMPLE_ROWS, SAMPLE_STINTS } from './sample.js';
import { compareSvg, placeholderSvg, stintSvg, type ChartSize, type CompareRow } from './svg.js';

export type ChartKind = 'compare' | 'stint';

export const isChartKind = (v: unknown): v is ChartKind => v === 'compare' || v === 'stint';

/** The key holder's live session and car, as the overlay shows it. */
export interface ChartSource {
  sessionKey: string;
  standings: readonly DriverView[];
  playerIdx: number | null;
  cameraIdx: number | null;
  occupant: (carIdx: number) => string | null;
  cars: CarRestriction;
}

export interface ChartServiceDeps {
  source: (holderId: number | null, ownerId: number | null) => Promise<ChartSource | null>;
  /** The built-ins and the owner's metrics. */
  metrics: (ownerId: number | null) => Promise<readonly ExposedMetric[]>;
  value: (
    sessionKey: string,
    def: MetricDefinition,
    target: MetricTarget,
    cars: CarRestriction,
  ) => Promise<MetricResult>;
  series: (
    sessionKey: string,
    def: MetricDefinition,
    target: MetricTarget,
    cars: CarRestriction,
  ) => Promise<MetricSeriesResult>;
  driverNames: (sessionKey: string, carIdx: number) => Promise<ReadonlyMap<string, string>>;
  logger: NamespacedLogger;
}

export interface ChartViewer {
  userId: number | null;
  ownerId: number | null;
}

const DEFAULTS: Record<ChartKind, ChartSize> = {
  compare: { width: 640, height: 240, title: 'Average lap' },
  stint: { width: 800, height: 360, title: 'Pace by stint' },
};

/** With one of these in `who`, rows are labelled by class position, so the numbers belong to one order. */
const CLASS_ALIASES: readonly Alias[] = ['classAhead', 'classBehind', 'classLeader'];

const str = (v: unknown) => (typeof v === 'string' ? v : '');

function dimension(v: unknown, fallback: number): number {
  const n = Number(str(v) || NaN);
  return Number.isFinite(n) ? Math.min(1920, Math.max(100, Math.round(n))) : fallback;
}

const targetOf = (t: AliasTarget): MetricTarget =>
  t.kind === 'car' ? { carIdx: t.id } : t.kind === 'driver' ? { driverId: t.id } : {};

export class ChartService {
  constructor(private readonly deps: ChartServiceDeps) {}

  /** Always an SVG: a broken image must never reach a stream. */
  async render(
    kind: ChartKind,
    query: Record<string, unknown>,
    viewer: ChartViewer,
  ): Promise<string> {
    const size: ChartSize = {
      width: dimension(query.w, DEFAULTS[kind].width),
      height: dimension(query.h, DEFAULTS[kind].height),
      title: str(query.title).slice(0, 60) || DEFAULTS[kind].title,
    };
    const say = (message: string) => placeholderSvg(message, size);

    let who: Alias[] = [];
    if (kind === 'compare') {
      const asked = str(query.who).split(',').filter(Boolean);
      const known = (a: string): a is Alias =>
        a !== 'session' && (ALL_ALIASES as readonly string[]).includes(a);
      const bad = asked.find((a) => !known(a));
      if (bad !== undefined) return say(`Unknown car or driver: ${bad.slice(0, 40)}`);
      who = asked.filter(known);
      if (who.length < 2 || who.length > 4) return say('who takes two to four entries');
    }

    if (query.source === 'sample') {
      return kind === 'compare'
        ? compareSvg(SAMPLE_ROWS.slice(0, who.length), size)
        : stintSvg(SAMPLE_STINTS, SAMPLE_NAMES, size);
    }

    try {
      const source = await this.deps.source(viewer.userId, viewer.ownerId);
      if (!source) return say('No live session');

      const slug = str(query.metric);
      const metric = (await this.deps.metrics(viewer.ownerId)).find((m) => m.slug === slug);
      if (!metric) return say(`Unknown metric: ${slug.slice(0, 40)}`);
      const def = metric.definition;
      if (def.source !== 'laps' || def.field !== 'lap_time') {
        return say(`${slug} is not a lap time metric`);
      }
      const series = def.shape === 'series';
      if (kind === 'compare' && series) return say(`${slug} is a series, not a single value`);
      if (kind === 'stint' && (!series || def.groupBy !== 'stint')) {
        return say(`${slug} is not a series by stint`);
      }

      const targets = resolveTargets(source, def);
      return kind === 'compare'
        ? await this.compare(source, def, who, targets, size)
        : await this.stints(source, def, targets.player, size);
    } catch (err) {
      this.deps.logger.warn('Drawing an overlay chart failed', { error: String(err) });
      return say('Chart unavailable');
    }
  }

  private async compare(
    source: ChartSource,
    def: MetricDefinition,
    who: readonly Alias[],
    targets: Record<Alias, AliasTarget | null>,
    size: ChartSize,
  ): Promise<string> {
    const missing = who.find((a) => targets[a] === null);
    if (missing) return placeholderSvg(`Nobody to show for ${missing}`, size);
    const rows: CompareRow[] = [];
    const inClass = who.some((a) => CLASS_ALIASES.includes(a));
    // One at a time: the pool has two connections, shared with every overlay's metrics.
    for (const alias of who) {
      const target = targets[alias]!;
      const result = await this.deps.value(source.sessionKey, def, targetOf(target), source.cars);
      const carIdx =
        target.kind === 'car'
          ? target.id
          : alias === 'cameraDriver'
            ? source.cameraIdx
            : source.playerIdx;
      const car = source.standings.find((s) => s.carIdx === carIdx);
      const position = inClass ? car?.classPosition : car?.position;
      rows.push({
        label: position ? `P${position}` : '—',
        name: car?.abbrevName ?? car?.name ?? '',
        seconds: result.value,
      });
    }
    return compareSvg(rows, size);
  }

  private async stints(
    source: ChartSource,
    def: MetricDefinition,
    target: AliasTarget | null,
    size: ChartSize,
  ): Promise<string> {
    if (target?.kind !== 'car') return placeholderSvg('No car to show', size);
    const result = await this.deps.series(source.sessionKey, def, targetOf(target), source.cars);
    const names = await this.deps.driverNames(source.sessionKey, target.id);
    const points = result.points.map((p, i) => ({
      stint: p.x,
      driverId: p.driverId ?? null,
      seconds: p.y,
      open: result.partial && i === result.points.length - 1,
    }));
    return stintSvg(points, names, size);
  }
}
