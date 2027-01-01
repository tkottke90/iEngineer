import type { PlanCheck, ScheduleDetail } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog } from '@/components/dialog';
import { Drawer } from '@/components/drawer';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { Panel } from './setup-panels';
import {
  lapsText,
  PROGRESS_LABELS,
  progressState,
  RULE_NAMES,
  ruleAnchor,
  warningText,
} from './schedule.utils';

// The team's panels beside the signup list (Docs/Specs/schedule-team-panel.md, schedule-signup.md §4): the Team panel
// (each member's stints and progress, SU14, and the caller's laps against the fair share, SU5, P8) with its drawer of
// details and the owner's Remove; and the warnings (RL5), which the page renders in the left column under Share. Each
// reads `checkPlan`, so it follows every tap.

/** The caller first, then the roster in join order. */
const youFirst = <T extends { userId: number }>(rows: readonly T[], you: number): T[] => [
  ...rows.filter((r) => r.userId === you),
  ...rows.filter((r) => r.userId !== you),
];

function Chip({ d, userId }: { d: ScheduleDetail; userId: number }) {
  const m = d.members.find((x) => x.userId === userId);
  return (
    <span class="flex items-center gap-2">
      <span class="h-3 w-3 shrink-0 rounded-full" style={{ background: m?.colour }} />
      {m?.name ?? 'Someone'}
      {userId === d.you && <span class="text-xs text-text-muted">(you)</span>}
      {m?.owner && <span class="text-xs text-text-muted">Owner</span>}
    </span>
  );
}

function ProgressTag({ check, userId }: { check: PlanCheck; userId: number }) {
  const state = check.progress.find((p) => p.userId === userId)?.state ?? 'not_started';
  return (
    <span class="ht-tag" data-state={progressState(state)}>
      {PROGRESS_LABELS[state]}
    </span>
  );
}

const NO_FAIR_SHARE = 'Set the duration and planned lap time to see the fair share.';

export function TeamPanels({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const check = setup.check.value;
  if (!check) return null;
  return <TeamPanel setup={setup} d={d} check={check} />;
}

function TeamPanel({
  setup,
  d,
  check,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  check: PlanCheck;
}) {
  const open = useSignal(false);
  const { fairShare } = check;
  const mine = check.totals.find((t) => t.userId === d.you);
  return (
    <Panel
      title="Team"
      action={
        <button type="button" class={KEY} onClick={() => (open.value = true)}>
          Details
        </button>
      }
    >
      <table aria-label="Team" class="w-full text-sm">
        <thead>
          <tr class="text-left text-xs text-text-muted">
            <th class="font-normal">Member</th>
            <th class="font-normal">Drive</th>
            <th class="font-normal">Spot</th>
            <th class="font-normal">Progress</th>
          </tr>
        </thead>
        <tbody>
          {youFirst(check.totals, d.you).map((t) => (
            <tr key={t.userId} class="border-t border-border">
              <td class="py-1">
                <Chip d={d} userId={t.userId} />
              </td>
              <td>{t.driving}</td>
              <td>{t.spotting}</td>
              <td>
                <ProgressTag check={check} userId={t.userId} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p class="m-0 text-xs text-text-muted">
        {fairShare && mine
          ? `You: ${lapsText(mine.projectedLaps)} laps · fair share ${fairShare.laps} each`
          : NO_FAIR_SHARE}
      </p>
      <Unlinked setup={setup} d={d} />
      {open.value && (
        <TeamDrawer setup={setup} d={d} check={check} onClose={() => (open.value = false)} />
      )}
    </Panel>
  );
}

/** Who an alert can only name, not ping (Docs/Specs/discord-schedule-alerts.md §1). */
function Unlinked({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const alerts = setup.alerts.value;
  if (!alerts?.channel || alerts.unlinked.length === 0) return null;
  const names = d.members.filter((m) => alerts.unlinked.includes(m.userId)).map((m) => m.name);
  return <p class="m-0 text-xs text-text-muted">Not connected to Discord: {names.join(', ')}</p>;
}

function TeamDrawer({
  setup,
  d,
  check,
  onClose,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  check: PlanCheck;
  onClose: () => void;
}) {
  const removing = useSignal<ScheduleDetail['members'][number] | null>(null);
  const held = (userId: number) => setup.positions.value.filter((p) => p.userId === userId).length;
  const { fairShare } = check;
  return (
    <Drawer title="Team" onClose={onClose}>
      <div class="flex flex-col gap-4">
        <ul aria-label="Members" class="m-0 flex list-none flex-col gap-2 p-0">
          {youFirst(check.totals, d.you).map((t) => {
            const m = d.members.find((x) => x.userId === t.userId);
            return (
              <li
                key={t.userId}
                class="flex flex-col gap-1 rounded-theme border border-border p-3 text-sm"
              >
                <span class="flex items-center gap-2">
                  <span class="flex-1">
                    <Chip d={d} userId={t.userId} />
                  </span>
                  {m && d.can.removeMember && !m.owner && (
                    <button
                      type="button"
                      class={KEY}
                      aria-label={`Remove ${m.name}`}
                      onClick={() => (removing.value = m)}
                    >
                      Remove
                    </button>
                  )}
                </span>
                <span class="text-xs text-text-muted">
                  Drives {t.driving} · Spots {t.spotting} · {lapsText(t.projectedLaps)} laps ·{' '}
                  {t.target === null ? 'No target' : `Target ${t.target}`}
                </span>
                <span>
                  <ProgressTag check={check} userId={t.userId} />
                </span>
              </li>
            );
          })}
        </ul>
        <p class="m-0 text-xs text-text-muted">
          {fairShare
            ? `Fair share: ${fairShare.laps} laps each. The roster count (${fairShare.driverCount}) stands in until the session reports its drivers.`
            : NO_FAIR_SHARE}
        </p>
        <p class="m-0 text-xs text-text-muted">
          Done is a position held, with availability and preferences set.
        </p>
        <p class="m-0 text-xs text-text-muted">
          Drivers join by opening the team link. A removed driver can rejoin with it.
        </p>
      </div>
      {removing.value && (
        <ConfirmDialog
          title={`Remove ${removing.value.name}?`}
          confirmLabel="Remove"
          pendingLabel="Removing…"
          onClose={() => (removing.value = null)}
          onConfirm={async () => {
            const outcome = await setup.removeMember(removing.value!.userId);
            if (outcome.ok) removing.value = null;
            return outcome;
          }}
        >
          {removalText(removing.value.name, held(removing.value.userId))}
        </ConfirmDialog>
      )}
    </Drawer>
  );
}

/** What removing a driver takes with it (schedule-core.md §4). */
function removalText(name: string, positions: number): string {
  const clears =
    positions === 0
      ? `${name} holds no positions.`
      : `This clears the ${positions} ${positions === 1 ? 'position' : 'positions'} ${name} holds.`;
  return `${clears} Their availability and preferences for this schedule go too. They can rejoin with the link.`;
}

export function WarningsPanel({ d, check }: { d: ScheduleDetail; check: PlanCheck }) {
  const nameOf = (userId: number) => d.members.find((m) => m.userId === userId)?.name ?? 'Someone';
  return (
    <Panel title="Warnings">
      {check.warnings.length === 0 ? (
        <p class="m-0 text-sm text-text-muted">The plan breaks no rule.</p>
      ) : (
        <ul aria-label="Warnings" class="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
          {check.warnings.map((w) => (
            <li key={`${w.rule}:${w.userId}:${w.slots.join()}`}>
              {/* Availability is a member's own setting, not a rule, so it has nothing to link to. */}
              {w.rule === 'availability' ? (
                <strong>{RULE_NAMES[w.rule]}</strong>
              ) : (
                <a href={`#${ruleAnchor(w.rule)}`} class="font-bold">
                  {RULE_NAMES[w.rule]}
                </a>
              )}{' '}
              <span class="text-danger-500">{warningText(w, nameOf(w.userId), d)}</span>
            </li>
          ))}
        </ul>
      )}
      <p class="m-0 text-xs text-text-muted">Warnings never block a signup.</p>
    </Panel>
  );
}
