import type { LiveScope, RaceState } from '@iracing-engineer/types';
import { useSignal, type ReadonlySignal } from '@preact/signals';
import { X } from 'lucide-preact';
import { useEffect, useRef } from 'preact/hooks';
import { TeamReportModel } from '@/models/team-report.model';
import { cn } from '@/utilities/cn';
import { TREND_CLASS } from './battle.utils';
import { classRows, isRace } from './insights-class.utils';
import { CELL, DriversTab, HEAD, NUMBER, TABLE, TeamTab } from './insights-team';
import { rowScrollTop } from './spotter-view.utils';

interface InsightsDrawerProps {
  open: boolean;
  onClose: () => void;
  /** The live session and the car Race Control follows. */
  scope: LiveScope | null;
  race: ReadonlySignal<RaceState | null>;
  /** For tests; one per page otherwise. */
  model?: TeamReportModel;
}

const TABS = ['Team', 'Drivers', 'Class'] as const;
type Tab = (typeof TABS)[number];

/**
 * The team's performance beside the Spotter view, for the car Race Control follows
 * (Docs/Specs/spotter-insights-views.md): the team's contribution and risk, each driver, and the class.
 */
export function InsightsDrawer({ open, onClose, scope, race, model: given }: InsightsDrawerProps) {
  const ref = useRef<TeamReportModel | null>(null);
  ref.current ??= given ?? new TeamReportModel();
  const model = ref.current;
  const closeButton = useRef<HTMLButtonElement>(null);
  const tab = useSignal<Tab>('Team');

  const sessionKey = scope?.sessionKey;
  const carIdx = scope?.carIdx ?? race.value?.hero?.carIdx;
  useEffect(() => {
    model.watch(open && sessionKey && carIdx != null ? { sessionKey, carIdx } : null);
  }, [model, open, sessionKey, carIdx]);
  useEffect(() => () => model.stop(), [model]);

  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const car = carIdx != null ? race.value?.field[carIdx] : undefined;
  const following = car ? ['#' + car.carNumber, car.teamName].filter(Boolean).join(' ') : null;

  return (
    // A non-modal <dialog> as the Camera drawer is: the Spotter view beside it stays live and usable.
    <dialog
      open
      id="insights-drawer"
      aria-label="Insights"
      class="ht-plate fixed inset-y-0 right-0 left-auto z-40 m-0 flex h-auto max-h-none w-[90%] max-w-none flex-col gap-4 overflow-hidden border-0 bg-transparent text-text md:w-[50%]"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 class="ht-plate-title">Insights</h2>
          {following && <p class="mt-1 mb-0 text-sm text-text-muted">Following {following}</p>}
        </div>
        <button
          ref={closeButton}
          type="button"
          aria-label="Close insights"
          class="cursor-pointer rounded-theme-sm p-1 text-text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-brand-500"
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div role="tablist" aria-label="Insights views" class="flex gap-2">
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            class="ht-navkey cursor-pointer px-2.5 py-1 text-xs"
            aria-selected={tab.value === name}
            aria-pressed={tab.value === name}
            onClick={() => (tab.value = name)}
          >
            {name}
          </button>
        ))}
      </div>

      {!scope ? (
        <p class="m-0 text-sm text-text-muted">No live session</p>
      ) : tab.value === 'Class' ? (
        <ClassTab race={race} />
      ) : (
        <Report model={model} tab={tab.value} />
      )}
    </dialog>
  );
}

function Report({ model, tab }: { model: TeamReportModel; tab: Tab }) {
  const report = model.report.value;
  const failed = model.failed.value;
  return (
    <section class="flex min-h-0 flex-col gap-3 overflow-y-auto" aria-label={tab}>
      {failed && (
        <p role="alert" class="m-0 text-sm text-warning-500">
          {report ? "Couldn't refresh · showing the last result" : "Couldn't load the team figures"}
        </p>
      )}
      {!report ? (
        !failed && <p class="m-0 text-sm text-text-muted">Loading…</p>
      ) : tab === 'Team' ? (
        <TeamTab report={report} model={model} />
      ) : (
        <DriversTab report={report} />
      )}
    </section>
  );
}

function ClassTab({ race }: { race: ReadonlySignal<RaceState | null> }) {
  const state = race.value;
  const rows = state ? classRows(state) : [];
  const racing = state ? isRace(state) : false;
  const scroller = useRef<HTMLDivElement>(null);
  const hasUs = rows.some((r) => r.isUs);

  // Our row in view when it first shows; after that the scroll position is the user's.
  useEffect(() => {
    const list = scroller.current;
    const row = list?.querySelector<HTMLElement>('tr[data-us]');
    if (list && row) list.scrollTop = rowScrollTop(list, row);
  }, [hasUs]);

  if (rows.length === 0) return <p class="m-0 text-sm text-text-muted">No cars yet</p>;
  return (
    <div ref={scroller} class="relative min-h-0 overflow-auto">
      <table class={TABLE} aria-label="Class comparison">
        <thead class={cn(HEAD, 'sticky top-0 bg-surface-raised')}>
          <tr>
            <th class={CELL}>Pos</th>
            <th class={CELL}>Car · trend (last 5)</th>
            <th class={NUMBER}>Seen</th>
            <th class={NUMBER}>Best</th>
            <th class={NUMBER}>L5 avg</th>
            {racing && <th class={NUMBER}>+/−</th>}
            <th class={NUMBER}>Distance</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.carIdx}
              data-us={r.isUs ? '' : undefined}
              class={cn('border-t border-border-lo', r.isUs && 'font-bold text-brand-500')}
            >
              <td class={CELL}>{r.position}</td>
              <th scope="row" class={cn(CELL, 'text-left font-[inherit]')}>
                <span class="block max-w-44 truncate">
                  #{r.carNumber} {r.isUs ? 'Us' : r.team}
                </span>
                {!r.isUs && (
                  <span class={cn('block text-xs font-normal', TREND_CLASS[r.tone])}>
                    {r.trend}
                  </span>
                )}
              </th>
              <td class={NUMBER}>{r.drivers}</td>
              <td class={NUMBER}>{r.best}</td>
              <td class={NUMBER}>{r.average}</td>
              {racing && <td class={NUMBER}>{r.places}</td>}
              <td class={NUMBER}>{r.distance}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
