import type { LiveScope, RaceState } from '@iracing-engineer/types';
import { useSignal, useSignalEffect, type ReadonlySignal } from '@preact/signals';
import { Plus, X } from 'lucide-preact';
import { useEffect, useRef } from 'preact/hooks';
import { InsightsModel, PRESET_TABS, type TabId } from '@/models/insights.model';
import { cn } from '@/utilities/cn';
import { encodeQuery } from '../data-explorer/explore-query.utils';
import { LivePill } from '../data-explorer/live-pill';
import { ResultView } from '../data-explorer/results/result-view';
import { useExploreLive } from '../data-explorer/use-explore-live';

interface InsightsDrawerProps {
  open: boolean;
  onClose: () => void;
  /** The live session and the car Race Control follows. */
  scope: LiveScope | null;
  race: ReadonlySignal<RaceState | null>;
  /** For tests; one per page otherwise. */
  model?: InsightsModel;
}

const CHECK = 'flex items-center gap-2 text-sm text-text';
const PICK_LABELS = { player: 'Followed car' };

/**
 * Live Data Explorer charts beside the Spotter view, for the car Race Control follows
 * (Docs/Specs/race-control-insights-drawer.md): pinned tabs of the Live race presets and the user's saved metrics, one
 * chart at a time. Not immediate information: the trends behind what the Spotter view shows.
 */
export function InsightsDrawer({ open, onClose, scope, race, model: given }: InsightsDrawerProps) {
  const ref = useRef<InsightsModel | null>(null);
  ref.current ??= given ?? new InsightsModel();
  const model = ref.current;
  const closeButton = useRef<HTMLButtonElement>(null);
  const menu = useSignal(false);

  useEffect(() => {
    model.scope.value = scope;
  }, [model, scope]);

  useEffect(() => {
    model.active.value = open;
    if (!open) menu.value = false;
  }, [model, open, menu]);

  useSignalEffect(() => model.sync());
  useExploreLive(model.explore);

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

  const car = scope?.carIdx != null ? race.value?.field[scope.carIdx] : undefined;
  const following = car ? ['#' + car.carNumber, car.teamName].filter(Boolean).join(' ') : null;

  return (
    // A non-modal <dialog> as the Camera drawer is: the Spotter view beside it stays live and usable.
    <dialog
      open
      id="insights-drawer"
      aria-label="Insights"
      class="ht-plate fixed inset-y-0 right-0 left-auto z-40 m-0 flex h-auto max-h-none w-[90%] max-w-none flex-col gap-4 overflow-y-auto border-0 bg-transparent text-text md:w-[50%]"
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

      <div class="relative">
        <div role="tablist" aria-label="Pinned charts" class="flex gap-2 overflow-x-auto pb-1">
          {model.pinned.value.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              class="ht-navkey shrink-0 cursor-pointer px-2.5 py-1 text-xs"
              aria-selected={model.open.value === tab}
              aria-pressed={model.open.value === tab}
              onClick={() => model.choose(tab)}
            >
              {model.labelOf(tab).label}
            </button>
          ))}
          <button
            type="button"
            aria-label="Pin tabs"
            aria-expanded={menu.value}
            class="ht-navkey shrink-0 cursor-pointer px-2 py-1"
            onClick={() => (menu.value = !menu.value)}
          >
            <Plus size={14} aria-hidden="true" />
          </button>
        </div>
        {menu.value && <PinMenu model={model} />}
      </div>

      <Body model={model} scope={scope} />
    </dialog>
  );
}

/** Pin or unpin the Live race presets and the user's own saved metrics; the last tab stays. */
function PinMenu({ model }: { model: InsightsModel }) {
  const pinned = model.pinned.value;
  const box = (tab: TabId, label: string) => {
    const on = pinned.includes(tab);
    return (
      <label key={tab} class={CHECK}>
        <input
          type="checkbox"
          checked={on}
          disabled={on && pinned.length === 1}
          onChange={(e) => (e.currentTarget.checked ? model.pin(tab) : model.unpin(tab))}
        />
        {label}
      </label>
    );
  };
  const mine = model.mine.value;
  return (
    <div role="group" aria-label="Pin charts" class="ht-plate mt-2 flex flex-col gap-3 p-3">
      <fieldset class="flex flex-col gap-1.5">
        <legend class="mb-1 text-xs text-text-muted">Live race</legend>
        {PRESET_TABS.map((t) => box(t.id, t.example.name))}
      </fieldset>
      <fieldset class="flex flex-col gap-1.5">
        <legend class="mb-1 text-xs text-text-muted">My metrics</legend>
        {model.mineError.value ? (
          <p class="m-0 text-xs text-text-muted">Couldn't load your metrics</p>
        ) : mine === null ? (
          <p class="m-0 text-xs text-text-muted">Loading…</p>
        ) : mine.length === 0 ? (
          <p class="m-0 text-xs text-text-muted">
            No saved metrics yet: save one from the Data Explorer.
          </p>
        ) : (
          mine.map((m) => box(`metric:${m.id}`, m.name))
        )}
      </fieldset>
    </div>
  );
}

function Body({ model, scope }: { model: InsightsModel; scope: LiveScope | null }) {
  const explore = model.explore;
  if (!scope) return <p class="text-sm text-text-muted">No live session</p>;
  const { title } = model.labelOf(model.open.value);
  const result = explore.result.value;
  const ran = explore.ran.value;
  const error = explore.error.value;
  const view = result?.shape === 'value' ? 'stat' : 'lines';
  return (
    <section class="flex flex-col gap-3" aria-label={title}>
      <div class="flex items-center justify-between gap-3">
        <h3 class="m-0 text-sm font-semibold">{title}</h3>
        {result?.live && explore.status.value === 'ready' && <LivePill model={explore} />}
      </div>
      {error ? (
        <p role="alert" class="text-sm text-danger-500">
          {error}
        </p>
      ) : !result ? (
        <p class="text-sm text-text-muted">Loading…</p>
      ) : (
        <ResultView model={explore} pickLabels={PICK_LABELS} />
      )}
      {ran && (
        <a
          class={cn('self-start text-xs text-text-muted underline hover:text-text')}
          href={`/data-explorer?q=${encodeURIComponent(encodeQuery(ran))}&view=${view}`}
        >
          Open in Data Explorer ↗
        </a>
      )}
    </section>
  );
}
