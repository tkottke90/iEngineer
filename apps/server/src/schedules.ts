import type { ScheduleLinkChoice } from '@iracing-engineer/types';
import type { Application } from 'express';
import { createSchedulePublisher } from './entities/schedules/schedule-publisher.js';
import { ScheduleService } from './entities/schedules/schedule-service.js';

/** The room a schedule's viewers join for `schedule:changed` (Docs/Specs/schedule-undo-live.md §2). */
export const scheduleRoom = (id: number): string => `schedule:${id}`;

/**
 * Attaches the endurance schedules (Docs/Specs/schedule-core.md). They use the shared database client. Each committed
 * change is pushed to the schedule's room; `app.channels` is read when a push is sent, since the WebSockets are set up
 * after the schedules.
 */
export function setupSchedules(app: Application) {
  const publisher = createSchedulePublisher((id, lastGroupId) => {
    app.channels?.publish(scheduleRoom(id), {
      type: 'schedule:changed',
      details: { id, lastGroupId },
    });
    // The binder follows links and rosters (Docs/Specs/schedule-session-link.md §2); it is set up after the schedules.
    // A plan change moves the forecast's drift, so the plan state is re-evaluated once the binder has the change
    // (Docs/Specs/schedule-off-plan.md §3).
    void app.scheduleLinks?.onScheduleChanged(id).then(() => app.scheduleOffPlan?.evaluate(id));
  });
  app.schedules = new ScheduleService(app.dao.schedules, undefined, publisher.notify, (userId) =>
    linkChoicesOf(app, userId),
  );
  return app.schedules;
}

/**
 * The owner's live sessions to link a schedule to (L5, AS3): the live sessions they are bound to, one per subsession,
 * with the newest key's track and type.
 */
async function linkChoicesOf(app: Application, userId: number): Promise<ScheduleLinkChoice[]> {
  if (!app.sessionMembership || !app.sessions) return [];
  const keys = new Set(await app.sessionMembership.liveKeysOf(userId));
  const byBase = new Map<string, ScheduleLinkChoice>();
  for (const context of app.sessions.list()) {
    if (context.key === null || context.base === null || !keys.has(context.key)) continue;
    const info = context.telemetry.sessionInfo;
    byBase.set(context.base, {
      sessionBase: context.base,
      key: context.key,
      track: info?.track_display_name ?? info?.track_name ?? null,
      type: info?.session_type ?? null,
      startedAt: new Date(context.openedAt).toISOString(),
    });
  }
  return [...byBase.values()];
}
