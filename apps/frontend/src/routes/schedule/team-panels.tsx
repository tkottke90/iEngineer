import type { PlanCheck, ScheduleDetail } from '@iracing-engineer/types';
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

// The team's panels beside the signup list (Docs/Specs/schedule-signup.md §4): totals and the fair share (SU5, P8),
// the warnings (RL5) and the progress list (SU14). Each reads `checkPlan`, so it follows every tap.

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
    </span>
  );
}

export function TeamPanels({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const check = setup.check.value;
  if (!check) return null;
  return (
    <>
      <TotalsPanel d={d} check={check} />
      <WarningsPanel d={d} check={check} />
      <ProgressPanel d={d} check={check} />
    </>
  );
}

function TotalsPanel({ d, check }: { d: ScheduleDetail; check: PlanCheck }) {
  const { fairShare } = check;
  return (
    <Panel title="Team totals">
      <table aria-label="Team totals" class="w-full text-sm">
        <thead>
          <tr class="text-left text-xs text-text-muted">
            <th class="font-normal">Member</th>
            <th class="font-normal">Drive</th>
            <th class="font-normal">Spot</th>
            <th class="font-normal">Laps</th>
            <th class="font-normal">Target</th>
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
              <td>{lapsText(t.projectedLaps)}</td>
              <td>{t.target ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p class="m-0 text-xs text-text-muted">
        {fairShare
          ? `Fair share: ${fairShare.laps} laps each. The roster count (${fairShare.driverCount}) stands in until the session reports its drivers.`
          : 'Set the duration and planned lap time to see the fair share.'}
      </p>
    </Panel>
  );
}

function WarningsPanel({ d, check }: { d: ScheduleDetail; check: PlanCheck }) {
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

function ProgressPanel({ d, check }: { d: ScheduleDetail; check: PlanCheck }) {
  return (
    <Panel title="Progress">
      <ul aria-label="Progress" class="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
        {youFirst(check.progress, d.you).map((p) => (
          <li key={p.userId} class="flex items-center gap-2">
            <span class="flex-1">
              <Chip d={d} userId={p.userId} />
            </span>
            <span class="ht-tag" data-state={progressState(p.state)}>
              {PROGRESS_LABELS[p.state]}
            </span>
          </li>
        ))}
      </ul>
      <p class="m-0 text-xs text-text-muted">
        Done is a position held, with availability and preferences set.
      </p>
    </Panel>
  );
}
