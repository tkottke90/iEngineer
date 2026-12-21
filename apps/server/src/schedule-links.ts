import type { Application } from 'express';
import { ScheduleLinks } from './entities/schedules/schedule-links.js';

/**
 * Attaches the schedule binder (Docs/Specs/schedule-session-link.md §2). It needs the sessions, the membership and the
 * schedules, so it is set up after the telemetry; it starts before the registry recovers its sessions.
 */
export function setupScheduleLinks(app: Application) {
  app.scheduleLinks = new ScheduleLinks({
    registry: app.sessions,
    owners: app.clients,
    membership: app.sessionMembership,
    schedules: app.schedules,
    dao: {
      linkedSchedules: () => app.dao.schedules.linkedSchedules(),
      linkedSchedule: (id) => app.dao.schedules.linkedSchedule(id),
      iracingIdsOf: (ids) => app.dao.schedules.iracingIdsOf(ids),
      syncSchedule: (base, wanted) => app.dao.userSessions.syncSchedule(base, wanted),
    },
    logger: app.logger.createChildLogger('schedule-links'),
    // Live viewers are set up after the binder.
    onViewersChanged: (userIds) => {
      for (const userId of userIds) void app.liveViewers?.reconcile(userId);
    },
  });
  return app.scheduleLinks;
}
