import type { ExploreCatalogue, ExploreQuery } from '@iracing-engineer/types';
import { useSignal, type Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useRef } from 'preact/hooks';
import { KEY } from '@/components/camera/camera-controls';
import type { SessionCar } from '@/services/explore.service';
import { cn } from '@/utilities/cn';
import {
  AggregateEditor,
  AxisEditor,
  FilterEditor,
  LayersEditor,
  GroupEditor,
  SessionsEditor,
  SourceEditor,
  ViewEditor,
} from './editors';
import {
  aggregateLabel,
  axisName,
  filterChips,
  layersLabel,
  type FlagsMode,
  type GapsMode,
  type LineWidth,
  type YRange,
  groupsOf,
  humanize,
  sessionsLabel,
  type ExploreView,
  type SessionSummary,
} from './explore-query.utils';

type Stage = 'from' | 'sessions' | 'where' | 'group' | 'aggregate' | 'axis' | 'layers' | 'show';

const PANEL_ID = 'explore-chip-panel';
/** The panel's width in px (`w-88`), to keep it inside the bar. */
const PANEL_WIDTH = 352;

interface Open {
  stage: Stage;
  /** Which chip opened it (a stage can have several: one per filter or group). */
  chip: string;
  left: number;
  top: number;
}

export interface PipelineBarProps {
  query: Signal<ExploreQuery>;
  catalogue: ExploreCatalogue;
  sessions: readonly SessionSummary[];
  view: ExploreView;
  onView: (view: ExploreView) => void;
  /** The query's session's cars, for the car picker and the chip's numbers; null with several sessions. */
  cars?: readonly SessionCar[] | null;
  flags?: FlagsMode;
  onFlags?: (flags: FlagsMode) => void;
  gaps?: GapsMode;
  onGaps?: (gaps: GapsMode) => void;
  lineWidth?: LineWidth;
  onLineWidth?: (width: LineWidth) => void;
  yRange?: YRange | null;
  autoY?: YRange | null;
  field?: string;
  onYRange?: (range: YRange | null) => void;
}

/**
 * The query as a row of chips, one per stage (Docs/Specs/data-explorer-view.md §3). A chip opens its editor in a panel
 * anchored under it; one panel is open at a time, and an outside click or Escape closes it. The panel is placed from the
 * chip's position rather than with the Popover API, which jsdom lacks.
 */
export function PipelineBar({
  query,
  catalogue,
  sessions,
  view,
  onView,
  cars = null,
  flags = 'hide',
  onFlags,
  gaps = 'break',
  onGaps,
  lineWidth = 2,
  onLineWidth,
  yRange = null,
  autoY = null,
  field,
  onYRange,
}: PipelineBarProps) {
  const open = useSignal<Open | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const q = query.value;
  const current = open.value;

  const close = useCallback(
    (focus: boolean) => {
      open.value = null;
      if (focus) opener.current?.focus();
    },
    [open],
  );

  useEffect(() => {
    if (!current) return;
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panel.current?.contains(target) || opener.current?.contains(target)) return;
      close(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(true);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [current, close]);

  const toggle = (stage: Stage, chip: string, button: HTMLButtonElement) => {
    if (open.value?.chip === chip) return close(false);
    opener.current = button;
    const barRect = bar.current?.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    const width = barRect?.width ?? 0;
    const left = Math.max(0, Math.min(rect.left - (barRect?.left ?? 0), width - PANEL_WIDTH));
    open.value = { stage, chip, left, top: rect.bottom - (barRect?.top ?? 0) + 6 };
  };

  const chip = (stage: Stage, id: string, label: ComponentChildren, aria?: string) => (
    <button
      key={id}
      type="button"
      class={cn(KEY, 'normal-case tracking-normal')}
      aria-expanded={current?.chip === id}
      aria-controls={PANEL_ID}
      aria-label={aria}
      onClick={(e) => toggle(stage, id, e.currentTarget)}
    >
      {label}
    </button>
  );
  // Dimmed rather than muted: a lit (open) chip is lime, and muted ink would vanish on it.
  const stageName = (name: string) => <span class="mr-1.5 uppercase opacity-60">{name}</span>;

  const onChange = (next: ExploreQuery) => (query.value = next);
  const props = { query: q, catalogue, onChange, cars };
  const groups = groupsOf(q);
  const numberOf = (carIdx: number) => cars?.find((c) => c.carIdx === carIdx)?.carNumber ?? null;
  const filters = filterChips(q, numberOf);
  const editor: Record<Stage, () => ComponentChildren> = {
    from: () => <SourceEditor {...props} />,
    sessions: () => <SessionsEditor {...props} sessions={sessions} />,
    where: () => <FilterEditor {...props} />,
    group: () => <GroupEditor {...props} />,
    aggregate: () => <AggregateEditor {...props} />,
    axis: () => <AxisEditor {...props} />,
    layers: () => <LayersEditor {...props} />,
    show: () => (
      <ViewEditor
        query={q}
        view={view}
        onView={onView}
        flags={flags}
        onFlags={onFlags}
        gaps={gaps}
        onGaps={onGaps}
        lineWidth={lineWidth}
        onLineWidth={onLineWidth}
        yRange={yRange}
        autoY={autoY}
        field={field}
        onYRange={onYRange}
      />
    ),
  };

  return (
    <div ref={bar} class="relative w-full">
      <div role="toolbar" aria-label="Query" class="flex flex-wrap items-center gap-2">
        {chip('from', 'from', [stageName('from'), `${humanize(q.source)} · ${humanize(q.field)}`])}
        {chip('sessions', 'sessions', [stageName('sessions'), sessionsLabel(q, sessions)])}
        {filters.map((f) => chip('where', `where:${f.key}`, [stageName('where'), f.label]))}
        {chip('where', 'where:+', '+ filter', 'Add a filter')}
        {groups.map((g) => chip('group', `group:${g}`, [stageName('group'), g]))}
        {groups.length < catalogue.limits.maxGroups &&
          chip('group', 'group:+', '+ group', 'Add a group')}
        {chip('aggregate', 'aggregate', [stageName('aggregate'), aggregateLabel(q)])}
        {chip('axis', 'axis', [stageName('axis'), q.axis ? axisName(q.axis) : 'none'])}
        {q.axis && chip('layers', 'layers', [stageName('layers'), layersLabel(q)])}
        {chip('show', 'show', [stageName('show'), view])}
      </div>
      {current && (
        <div
          ref={panel}
          id={PANEL_ID}
          role="dialog"
          aria-label={`Edit ${current.stage}`}
          class="ht-plate absolute z-20 w-88 max-w-full p-4"
          style={{ left: `${current.left}px`, top: `${current.top}px` }}
        >
          {editor[current.stage]()}
        </div>
      )}
    </div>
  );
}
