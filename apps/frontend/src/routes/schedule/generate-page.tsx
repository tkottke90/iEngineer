import {
  generatePlans,
  type Candidate,
  type CandidateKind,
  type GenerateMode,
  type PlanCheck,
  type ScheduleDetail,
  type SchedulePosition,
  type Slot,
} from '@iracing-engineer/types';
import { useComputed, useSignal } from '@preact/signals';
import { Fragment, type ComponentChildren } from 'preact';
import { useEffect, useMemo } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog } from '@/components/dialog';
import { ScheduleSetup } from '@/models/schedule-setup.model';
import {
  CANDIDATE_TITLES,
  STATUS_LABELS,
  candidateSummary,
  lapsText,
  schedulePath,
  slotTimeText,
  statusState,
  warningText,
} from './schedule.utils';
import { ScheduleLayout, type Crumb } from './schedule-layout';
import { Panel } from './setup-panels';

// The Generate page (Docs/Specs/schedule-generate.md §3; mockup schedule-generate.html): three candidate plans the
// browser makes from the schedule (`generatePlans`), a preview of one, and Apply, which records it as one change
// group. The candidates follow every change to the schedule, since they are made from what the page shows.

const LIST: Crumb = { label: 'Schedules', href: '/schedule' };
// Apply and Preview are race-day taps on a phone (M6): at least 40 px below md.
const BIG_KEY = `${KEY} min-h-10 md:min-h-0`;

export function GeneratePage({ setup: given }: { setup?: ScheduleSetup }) {
  const { params } = useRoute();
  const id = Number(params.id);
  const setup = useMemo(() => given ?? new ScheduleSetup(id), [given, id]);
  useEffect(() => void setup.load(), [setup]);
  useEffect(() => setup.watch(), [setup]);
  const d = setup.detail.value;

  return (
    <ScheduleLayout
      crumbs={
        d ? [LIST, { label: d.name, href: schedulePath(d.id) }, { label: 'Generate' }] : [LIST]
      }
      tag={d ? { label: STATUS_LABELS[d.status], state: statusState(d.status) } : undefined}
    >
      <div class="mx-auto flex w-full flex-col gap-4">
        {setup.status.value === 'error' && (
          <p role="alert" class="m-0 text-sm text-danger-500">
            {setup.error.value}
          </p>
        )}
        {d ? (
          <Generate setup={setup} d={d} />
        ) : (
          setup.status.value === 'loading' && <p class="m-0 text-sm text-text-muted">Loading…</p>
        )}
      </div>
    </ScheduleLayout>
  );
}

function Generate({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const { route } = useLocation();
  const mode = useSignal<GenerateMode>('fill');
  const selected = useSignal<CandidateKind>('even');
  const pending = useSignal(false);
  const error = useSignal<string | null>(null);
  const confirming = useSignal<Candidate | null>(null);
  // The group the candidates were first made from: a later one means the plan changed while the page was open.
  const seen = useSignal(d.lastGroupId);
  const result = useComputed(() => {
    const detail = setup.detail.value!;
    return generatePlans(
      { settings: detail, members: detail.members, positions: setup.positions.value },
      mode.value,
      // Pinned slots are kept as they are (Docs/Specs/schedule-locks-pins.md §2).
      { pinned: setup.pins.value },
    );
  });
  const check = setup.check.value;
  const pins = setup.pins.value;

  if (!d.can.generate) {
    return (
      <Note>
        {d.status === 'live'
          ? 'Generation is off while the schedule is Live. From here the plan changes through the in-race suggestions and manual edits.'
          : 'This schedule is completed, so its plan cannot change.'}{' '}
        <a href={schedulePath(d.id)}>Back to the schedule</a>
      </Note>
    );
  }
  if (!check || check.slots.length === 0) {
    return <Note>Set the duration and stint length to generate a plan.</Note>;
  }

  const named = setup.positions.value.length;
  // A pinned slot's empty positions are not filled, nor its names replaced (Docs/Specs/schedule-locks-pins.md §2).
  const pinnedPositions = setup.positions.value.filter((p) => pins.includes(p.slotNo));
  const fillable =
    check.openPositions -
    pins.filter((n) => n <= check.slots.length).length * 2 +
    pinnedPositions.length;
  const outcome = result.value;
  const apply = async (candidate: Candidate) => {
    pending.value = true;
    error.value = null;
    const current = new Map(setup.positions.value.map((p) => [`${p.slotNo}:${p.role}`, p.userId]));
    const done = await setup.applyPlan({
      mode: mode.value,
      candidate: candidate.kind,
      basedOn: setup.detail.value!.lastGroupId,
      positions: candidate.positions.filter(
        (p) => current.get(`${p.slotNo}:${p.role}`) !== p.userId,
      ),
    });
    pending.value = false;
    if (done.ok) {
      route(`${schedulePath(d.id)}?applied=${candidate.kind}`);
      return done;
    }
    // Most often the plan moved on: fetch it, so the candidates are made again from what is there now.
    error.value = done.message;
    seen.value = setup.detail.value!.lastGroupId;
    await setup.refresh();
    return done;
  };
  const choose = (candidate: Candidate) => {
    if (mode.value === 'regenerate' && candidate.replaced.length > 0) confirming.value = candidate;
    else void apply(candidate);
  };

  return (
    <>
      <p class="m-0 text-sm text-text-muted">{headline(d, check)}</p>
      {d.lastGroupId !== seen.value && (
        <p role="status" class="m-0 text-sm">
          The plan changed. The candidates are updated.
        </p>
      )}
      {error.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {error.value}
        </p>
      )}
      <Panel title="Generate a plan">
        {d.can.regenerate && (
          <div role="group" aria-label="What to generate" class="flex flex-wrap gap-2">
            <button
              type="button"
              class={KEY}
              aria-pressed={mode.value === 'fill'}
              onClick={() => (mode.value = 'fill')}
            >
              Fill open positions
            </button>
            <button
              type="button"
              class={KEY}
              aria-pressed={mode.value === 'regenerate'}
              onClick={() => (mode.value = 'regenerate')}
            >
              Regenerate everything
            </button>
          </div>
        )}
        <p class="m-0 text-sm text-text-muted">
          {mode.value === 'fill'
            ? `Fills only the ${fillable} open ${fillable === 1 ? 'position' : 'positions'}. The ${named} named ${named === 1 ? 'position is' : 'positions are'} kept as they are. Nothing changes until you apply one.`
            : 'Owner only. This replaces named positions too, so it asks first and shows what it would replace.'}
          {pins.length > 0 &&
            (pins.length === 1
              ? ' 1 pinned slot is kept as it is.'
              : ` ${pins.length} pinned slots are kept as they are.`)}
        </p>
      </Panel>
      {mode.value === 'fill' && fillable === 0 ? (
        <Note>Every position is named. Nothing to fill.</Note>
      ) : !outcome.ok ? (
        <Impossible d={d} slots={check.slots} positions={outcome.impossible} />
      ) : (
        <>
          <ul aria-label="Candidates" class="m-0 grid list-none gap-4 p-0 lg:grid-cols-3">
            {outcome.candidates.map((c) => (
              <CandidateCard
                key={c.kind}
                c={c}
                d={d}
                kept={setup.positions.value}
                mode={mode.value}
                selected={selected.value === c.kind}
                pending={pending.value}
                onPreview={() => (selected.value = c.kind)}
                onApply={() => choose(c)}
              />
            ))}
          </ul>
          <Preview
            c={outcome.candidates.find((c) => c.kind === selected.value)!}
            d={d}
            kept={mode.value === 'fill' ? setup.positions.value : pinnedPositions}
          />
        </>
      )}
      {confirming.value && (
        <ConfirmDialog
          title={`Replace ${confirming.value.replaced.length} ${confirming.value.replaced.length === 1 ? 'name' : 'names'}?`}
          confirmLabel="Apply"
          pendingLabel="Applying…"
          onClose={() => (confirming.value = null)}
          onConfirm={async () => {
            const done = await apply(confirming.value!);
            confirming.value = null;
            return done;
          }}
        >
          <ReplacedList d={d} replaced={confirming.value.replaced} />
          {pins.length > 0 && (
            <p class="m-0 mt-2 text-sm text-text-muted">Pinned slots keep their names.</p>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

/** `26 stints of 55 min · 728 laps planned · fair share 31 laps`. */
function headline(d: ScheduleDetail, check: PlanCheck): string {
  const parts = [`${check.slots.length} stints of ${d.stintMin} min`];
  if (check.fairShare) {
    parts.push(`${lapsText(check.fairShare.lapTotal)} laps planned`);
    parts.push(`fair share ${check.fairShare.laps} laps`);
  }
  return parts.join(' · ');
}

function Note({ children }: { children: ComponentChildren }) {
  return (
    <p role="status" class="m-0 rounded-theme border border-border bg-surface p-3 text-sm">
      {children}
    </p>
  );
}

const nameOf = (d: ScheduleDetail, userId: number) =>
  d.members.find((m) => m.userId === userId)?.name ?? 'Someone';

const slotHours = (d: ScheduleDetail, slot: Slot) =>
  `${slotTimeText(d.startsAt, slot.startMin)}–${slotTimeText(d.startsAt, slot.endMin)}`;

function Impossible({
  d,
  slots,
  positions,
}: {
  d: ScheduleDetail;
  slots: readonly Slot[];
  positions: readonly { slotNo: number; role: string }[];
}) {
  return (
    <section
      role="alert"
      aria-label="No plan"
      class="flex flex-col gap-2 rounded-theme border border-danger-500 p-3 text-sm"
    >
      <strong>No plan can fill every position.</strong>
      <ul class="m-0 flex list-none flex-col gap-1 p-0">
        {positions.map((p) => (
          <li key={`${p.slotNo}:${p.role}`}>
            Slot {p.slotNo}, {slotHours(d, slots[p.slotNo - 1])}, {p.role}: nobody is available.
          </li>
        ))}
      </ul>
      <span class="text-text-muted">
        Ask someone to open up those hours, or set those positions by hand.
      </span>
    </section>
  );
}

function CandidateCard({
  c,
  d,
  kept,
  mode,
  selected,
  pending,
  onPreview,
  onApply,
}: {
  c: Candidate;
  d: ScheduleDetail;
  kept: readonly SchedulePosition[];
  mode: GenerateMode;
  selected: boolean;
  pending: boolean;
  onPreview: () => void;
  onApply: () => void;
}) {
  const { stats } = c;
  const figures: [string, string][] = [
    [
      'Laps spread, most to least',
      stats.lapSpread === null ? '—' : `${lapsText(stats.lapSpread)} laps`,
    ],
    [
      'Warnings',
      stats.warnings + stats.ratherNot === 0
        ? 'None'
        : [
            stats.warnings > 0 ? `${stats.warnings} broken` : '',
            stats.ratherNot > 0 ? `${stats.ratherNot} rather-not` : '',
          ]
            .filter(Boolean)
            .join(', '),
    ],
    [
      'Target stints met',
      stats.targetsMet.of === 0 ? '—' : `${stats.targetsMet.met} of ${stats.targetsMet.of}`,
    ],
    [
      'Everyone above fair share',
      stats.aboveFairShare === null ? '—' : stats.aboveFairShare ? 'Yes' : 'No',
    ],
  ];
  return (
    <li
      aria-label={CANDIDATE_TITLES[c.kind]}
      class={`flex flex-col gap-3 rounded-theme border p-3 ${selected ? 'border-brand-500' : 'border-border'}`}
    >
      <div class="flex flex-col gap-1">
        <h3 class="m-0 text-sm font-bold">{CANDIDATE_TITLES[c.kind]}</h3>
        <p class="m-0 text-xs text-text-muted">{candidateSummary(stats, d)}</p>
      </div>
      <Timeline c={c} d={d} kept={mode === 'fill' ? kept : []} small />
      <dl class="m-0 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-xs">
        {figures.map(([k, v]) => (
          <Fragment key={k}>
            <dt class="text-text-muted">{k}</dt>
            <dd class="m-0 text-right font-bold">{v}</dd>
          </Fragment>
        ))}
      </dl>
      <div class="flex flex-wrap gap-2">
        <button type="button" class={BIG_KEY} aria-pressed={selected} onClick={onPreview}>
          Preview
        </button>
        <button type="button" class={BIG_KEY} disabled={pending} onClick={onApply}>
          {pending ? 'Applying…' : 'Apply'}
        </button>
      </div>
    </li>
  );
}

/**
 * The plan as a bar over the race, one segment a slot, coloured by its driver. A named position kept as it is has a
 * white underline; a slot with a warning is outlined.
 */
function Timeline({
  c,
  d,
  kept,
  small,
}: {
  c: Candidate;
  d: ScheduleDetail;
  kept: readonly SchedulePosition[];
  small?: boolean;
}) {
  const slots = c.check.slots;
  const length = slots[slots.length - 1]?.endMin ?? 1;
  const warned = new Set(c.check.warnings.flatMap((w) => w.slots));
  const keptDriver = new Set(kept.filter((p) => p.role === 'driver').map((p) => p.slotNo));
  return (
    <div class="overflow-x-auto">
      <div
        aria-hidden="true"
        class={`relative min-w-[32rem] md:min-w-0 ${small ? 'h-4' : 'h-8'} rounded-theme bg-surface`}
      >
        {slots.map((s) => {
          const driver = c.positions.find((p) => p.slotNo === s.n && p.role === 'driver')?.userId;
          const colour = d.members.find((m) => m.userId === driver)?.colour ?? 'transparent';
          return (
            <span
              key={s.n}
              title={`Slot ${s.n}: ${driver === undefined ? 'open' : nameOf(d, driver)}, ${slotHours(d, s)}${keptDriver.has(s.n) ? ' (named)' : ''}`}
              class="absolute inset-y-0 border-r border-void"
              style={{
                left: `${(s.startMin / length) * 100}%`,
                width: `${((s.endMin - s.startMin) / length) * 100}%`,
                background: colour,
                boxShadow: [
                  keptDriver.has(s.n) ? 'inset 0 -3px 0 #fff' : '',
                  warned.has(s.n) ? 'inset 0 0 0 2px #f5a623' : '',
                ]
                  .filter(Boolean)
                  .join(', '),
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

function Preview({
  c,
  d,
  kept,
}: {
  c: Candidate;
  d: ScheduleDetail;
  kept: readonly SchedulePosition[];
}) {
  const { check } = c;
  const fair = check.fairShare?.laps ?? null;
  return (
    <Panel title={`Preview · ${CANDIDATE_TITLES[c.kind]}`}>
      <Timeline c={c} d={d} kept={kept} />
      <p class="m-0 text-xs text-text-muted">
        Colour is the driver. A white underline is a named position, kept; an outlined slot has a
        warning.
      </p>
      <div class="overflow-x-auto">
        <table aria-label="Drivers" class="w-full text-sm">
          <thead>
            <tr class="text-left text-xs text-text-muted">
              <th class="font-normal">Driver</th>
              <th class="font-normal">Stints</th>
              <th class="font-normal">Laps</th>
              <th class="font-normal">{fair === null ? 'Fair share' : `Fair ${fair}`}</th>
              <th class="font-normal">Target</th>
            </tr>
          </thead>
          <tbody>
            {check.totals.map((t) => (
              <tr key={t.userId} class="border-t border-border">
                <td class="py-1">{nameOf(d, t.userId)}</td>
                <td>{t.driving}</td>
                <td>{lapsText(t.projectedLaps)}</td>
                <td>
                  {fair === null || t.projectedLaps === null
                    ? '—'
                    : t.projectedLaps >= fair
                      ? 'Yes'
                      : 'Short'}
                </td>
                <td>{t.target ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3 class="m-0 text-xs font-bold tracking-widest text-text-muted uppercase">
        Warnings for this candidate
      </h3>
      {check.warnings.length === 0 ? (
        <p class="m-0 text-sm text-text-muted">No broken rules.</p>
      ) : (
        <ul aria-label="Candidate warnings" class="m-0 flex list-none flex-col gap-1 p-0 text-sm">
          {check.warnings.map((w) => (
            <li key={`${w.rule}:${w.userId}:${w.slots.join()}`} class="text-danger-500">
              {warningText(w, nameOf(d, w.userId), d)}
            </li>
          ))}
        </ul>
      )}
      {c.replaced.length > 0 && <ReplacedList d={d} replaced={c.replaced} />}
    </Panel>
  );
}

function ReplacedList({
  d,
  replaced,
}: {
  d: ScheduleDetail;
  replaced: readonly SchedulePosition[];
}) {
  return (
    <div class="flex flex-col gap-1 text-sm">
      <strong>
        Replaces {replaced.length} {replaced.length === 1 ? 'name' : 'names'}
      </strong>
      <ul aria-label="Replaced names" class="m-0 flex list-none flex-col gap-0.5 p-0">
        {replaced.map((p) => (
          <li key={`${p.slotNo}:${p.role}`}>
            Slot {p.slotNo} {p.role}: {nameOf(d, p.userId)}
          </li>
        ))}
      </ul>
    </div>
  );
}
