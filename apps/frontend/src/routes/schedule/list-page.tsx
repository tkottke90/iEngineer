import type { ScheduleListItem } from '@iracing-engineer/types';
import { useComputed } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import { ScheduleList } from '@/models/schedule-list.model';
import { ListError } from '@/routes/stream-control/bundle-list';
import { updatedLabel } from '@/routes/stream-control/overlays.utils';
import {
  countText,
  durationText,
  filterCounts,
  filtered,
  filterLabel,
  initials,
  mainAction,
  parseStatusFilter,
  schedulePath,
  standingText,
  startText,
  STATUS_FILTERS,
  STATUS_LABELS,
  statusState,
  subtitle,
  type StatusFilter,
} from './schedule.utils';
import { ScheduleLayout } from './schedule-layout';

// The member's schedules (Docs/Specs/schedule-core.md §3; P12–P16; mockup schedules.html).

const ROW =
  'md:grid md:grid-cols-[minmax(0,2.3fr)_9rem_minmax(0,1.3fr)_minmax(0,1.2fr)_minmax(0,1.6fr)_minmax(0,1fr)_auto] md:items-center md:gap-x-4';

/** The filter, kept in the URL as `?status=` so a reload or a link keeps it. */
function useStatusFilter(): [StatusFilter, (next: StatusFilter) => void] {
  const { path, query, route } = useLocation();
  return [
    parseStatusFilter(query.status),
    (next) => route(next === 'all' ? path : `${path}?status=${next}`, true),
  ];
}

export function ScheduleListPage({ list: given }: { list?: ScheduleList }) {
  const list = useMemo(() => given ?? new ScheduleList(), [given]);
  useEffect(() => void list.load(), [list]);
  const [filter, setFilter] = useStatusFilter();
  const counts = useComputed(() => filterCounts(list.items.value));
  const summary = useComputed(() => countText(list.items.value));

  return (
    <ScheduleLayout
      crumbs={[{ label: 'Schedules' }]}
      actions={
        <>
          <span class="text-sm text-text-muted">{summary}</span>
          {/* One row that scrolls sideways on a phone, so the sub-header stays short (M6). */}
          <div
            role="group"
            aria-label="Status"
            class="flex max-w-full flex-nowrap gap-2 overflow-x-auto"
          >
            {STATUS_FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                class={`${KEY} shrink-0`}
                aria-pressed={f === filter}
                onClick={() => setFilter(f)}
              >
                {filterLabel(f)} · {counts.value[f]}
              </button>
            ))}
          </div>
          <button type="button" class={KEY} onClick={() => void list.create()}>
            + New schedule
          </button>
        </>
      }
    >
      <div class="mx-auto flex w-full max-w-7xl flex-col gap-4">
        <Notice list={list} />
        {list.status.value === 'error' && (
          <ListError error={list.error.value} onRetry={() => void list.load()} />
        )}
        <Rows list={list} filter={filter} />
      </div>
    </ScheduleLayout>
  );
}

function Notice({ list }: { list: ScheduleList }) {
  const notice = list.notice.value;
  if (!notice) return null;
  return (
    <div
      role="status"
      class="flex flex-wrap items-center gap-3 rounded-theme border border-brand-500 bg-surface p-3"
    >
      <p class="m-0 flex-1 text-sm">
        <strong class="text-brand-500">{notice.title}</strong>{' '}
        <span class="text-text-muted">{notice.body}</span>
      </p>
      <a class={KEY} href={schedulePath(notice.id)}>
        Set it up
      </a>
      <button type="button" class={KEY} onClick={() => list.dismiss()}>
        Dismiss
      </button>
    </div>
  );
}

function Rows({ list, filter }: { list: ScheduleList; filter: StatusFilter }) {
  const items = filtered(list.items.value, filter);
  if (list.status.value === 'loading' && items.length === 0) {
    return <p class="m-0 text-sm text-text-muted">Loading…</p>;
  }
  if (items.length === 0) {
    return (
      <p class="m-0 text-sm text-text-muted">
        {filter === 'all'
          ? 'No schedules yet. Make one, or open a link a team owner sent you.'
          : `No ${STATUS_LABELS[filter].toLowerCase()} schedules.`}
      </p>
    );
  }
  const now = Date.now();
  return (
    <section class="ht-plate p-2 md:p-4">
      <div
        class={`hidden px-2 pb-2 text-xs font-bold tracking-widest text-text-muted uppercase ${ROW}`}
        aria-hidden="true"
      >
        <span>Schedule</span>
        <span>Status</span>
        <span>Race</span>
        <span>Roster</span>
        <span>Where it stands</span>
        <span>Last edited</span>
        <span class="text-right">Actions</span>
      </div>
      <ul aria-label="Schedules" class="m-0 flex list-none flex-col p-0">
        {items.map((item) => (
          <Row key={item.id} item={item} now={now} onCopy={() => void list.copy(item)} />
        ))}
      </ul>
    </section>
  );
}

function Row({ item, now, onCopy }: { item: ScheduleListItem; now: number; onCopy: () => void }) {
  const action = mainAction(item.status);
  return (
    <li class={`flex flex-col gap-2 border-t border-border px-2 py-3 ${ROW}`}>
      <div class="min-w-0">
        <div class="font-bold">{item.name}</div>
        <div class="text-xs text-text-muted">{subtitle(item)}</div>
        <div class="text-xs font-bold tracking-wider text-text-muted uppercase">
          {item.isOwner ? 'You own this' : `Owner: ${item.owner.name}`}
        </div>
      </div>
      <div>
        <span class="ht-tag" data-state={statusState(item.status)}>
          {STATUS_LABELS[item.status]}
        </span>
      </div>
      <div class="text-sm">
        <div>{startText(item.startsAt)}</div>
        <div class="text-xs text-text-muted">{durationText(item.durationMin)}</div>
      </div>
      <ul aria-label="Roster" class="m-0 flex list-none flex-wrap gap-1 p-0">
        {item.roster.map((m) => (
          <li
            key={m.userId}
            title={m.name}
            class="rounded-theme px-1.5 py-0.5 text-xs font-bold text-black"
            style={{ background: m.colour }}
          >
            {initials(m.name)}
          </li>
        ))}
      </ul>
      <div class="text-sm">{standingText(item)}</div>
      <div class="text-xs text-text-muted">
        <div>{item.lastEdit.by ?? 'Someone'}</div>
        <div>{updatedLabel(Date.parse(item.lastEdit.at), now)}</div>
      </div>
      <div class="flex gap-2 md:justify-end">
        <a class={KEY} href={schedulePath(item.id)} aria-label={`${action} ${item.name}`}>
          {action}
        </a>
        {item.isOwner && (
          <button type="button" class={KEY} onClick={onCopy} aria-label={`Copy ${item.name}`}>
            Copy
          </button>
        )}
      </div>
    </li>
  );
}
