import { Router, type RequestHandler } from 'express';
import {
  CANDIDATE_KINDS,
  HAND_SET_STATUSES,
  POSITION_ROLES,
  type ApplyPlanRequest,
  type MySchedulePatch,
  type ScheduleLinkRequest,
  type PositionWrite,
  type ScheduleSettingsPatch,
} from '@iracing-engineer/types';
import { z } from 'zod';
import {
  ZodBodyValidator,
  ZodIdValidator,
  ZodParamValidator,
  ZodQueryValidator,
} from '../middleware/validation.js';
import { ScheduleSettingsPatchSchema } from '../utils/schedule-settings.utils.js';
import {
  MySchedulePatchSchema,
  PositionParamsSchema,
  PositionWriteSchema,
} from '../utils/schedule-signup.utils.js';

export interface SchedulesRouterDeps {
  requireUser: RequestHandler;
}

export const ScheduleStatusBodySchema = z.object({ status: z.enum(HAND_SET_STATUSES) });
const TokenParams = z.object({ token: z.string().min(1).max(64) });
const MemberParams = z.object({
  id: z.coerce.number().int(),
  userId: z.coerce.number().int(),
});
const groupCursor = z
  .string()
  .regex(/^\d+$/)
  .optional()
  .transform((v) => (v === undefined ? null : BigInt(v)));

const groupId = z
  .string()
  .regex(/^\d{1,19}$/)
  .transform((v) => BigInt(v));
export const UndoBodySchema = z.strictObject({ groupId });
export const RestoreBodySchema = z.strictObject({ to: groupId });

// A session key's base: a subsession id, `s<session id>`, or a replay's or offline run's `local-…` key.
export const LinkBodySchema = z
  .strictObject({
    sessionBase: z
      .string()
      .regex(/^[\w-]{1,80}$/)
      .optional(),
    next: z.literal(true).optional(),
  })
  .refine((b) => (b.sessionBase === undefined) !== (b.next === undefined), {
    message: 'Give a sessionBase, or next: true',
  });
export const EndRaceBodySchema = z.strictObject({ name: z.string().max(200) });

// Two positions a slot, and the limits allow at most 576 slots (2880 min of 5 min stints).
const MAX_PLAN_POSITIONS = 1152;
export const ApplyPlanBodySchema = z.strictObject({
  mode: z.enum(['fill', 'regenerate']),
  candidate: z.enum(CANDIDATE_KINDS),
  basedOn: z.string().regex(/^\d{1,19}$/),
  positions: z
    .array(
      z.strictObject({
        slotNo: z.number().int().min(1),
        role: z.enum(POSITION_ROLES),
        userId: z.number().int().min(1),
      }),
    )
    .max(MAX_PLAN_POSITIONS),
}) satisfies z.ZodType<ApplyPlanRequest>;

export const ScheduleChangesQuerySchema = z
  .object({
    before: groupCursor,
    after: groupCursor,
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine((q) => q.before === null || q.after === null, 'Give before or after, not both');

/**
 * `/api/v1/schedules` (Docs/Specs/schedule-core.md §2, schedule-signup.md §3), signed-in users only. A schedule the caller has not joined
 * answers 404, like a missing one; a member without the right answers 403.
 */
export function createSchedulesRouter({ requireUser }: SchedulesRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/', async (req, res) => {
    res.json(await req.app.schedules.list(req.user!.id));
  });

  router.post('/', async (req, res) => {
    res.status(201).json(await req.app.schedules.create(req.user!.id));
  });

  // Before the /:id routes, which would take "join" as an id.
  router.post('/join/:token', ZodParamValidator(TokenParams), async (req, res) => {
    res.json(await req.app.schedules.join(String(req.params.token), req.user!.id));
  });

  router.get('/:id', ZodIdValidator(), async (req, res) => {
    res.json(await req.app.schedules.get(Number(req.params.id), req.user!.id));
  });

  router.patch(
    '/:id',
    ZodIdValidator(),
    ZodBodyValidator(ScheduleSettingsPatchSchema),
    async (req, res) => {
      const patch = req.body as ScheduleSettingsPatch;
      res.json(await req.app.schedules.patch(Number(req.params.id), req.user!.id, patch));
    },
  );

  router.put(
    '/:id/status',
    ZodIdValidator(),
    ZodBodyValidator(ScheduleStatusBodySchema),
    async (req, res) => {
      const { status } = req.body as z.infer<typeof ScheduleStatusBodySchema>;
      res.json(await req.app.schedules.setStatus(Number(req.params.id), req.user!.id, status));
    },
  );

  router.post('/:id/copy', ZodIdValidator(), async (req, res) => {
    res.status(201).json(await req.app.schedules.copy(Number(req.params.id), req.user!.id));
  });

  router.delete('/:id', ZodIdValidator(), async (req, res) => {
    await req.app.schedules.remove(Number(req.params.id), req.user!.id);
    res.status(204).end();
  });

  router.delete('/:id/members/:userId', ZodParamValidator(MemberParams), async (req, res) => {
    const { id, userId } = req.params as unknown as z.infer<typeof MemberParams>;
    res.json(await req.app.schedules.removeMember(id, req.user!.id, userId));
  });

  router.put(
    '/:id/positions/:slotNo/:role',
    ZodParamValidator(PositionParamsSchema),
    ZodBodyValidator(PositionWriteSchema),
    async (req, res) => {
      const { id, slotNo, role } = req.params as unknown as z.infer<typeof PositionParamsSchema>;
      const { userId } = req.body as PositionWrite;
      res.json(await req.app.schedules.setPosition(id, req.user!.id, slotNo, role, userId));
    },
  );

  router.patch(
    '/:id/me',
    ZodIdValidator(),
    ZodBodyValidator(MySchedulePatchSchema),
    async (req, res) => {
      const patch = req.body as MySchedulePatch;
      res.json(await req.app.schedules.updateMine(Number(req.params.id), req.user!.id, patch));
    },
  );

  // Undo and restore (Docs/Specs/schedule-undo-live.md §2): each answers the schedule as it is afterwards.
  router.post('/:id/undo', ZodIdValidator(), ZodBodyValidator(UndoBodySchema), async (req, res) => {
    const { groupId } = req.body as z.infer<typeof UndoBodySchema>;
    res.json(await req.app.schedules.undo(Number(req.params.id), req.user!.id, groupId));
  });

  router.post(
    '/:id/restore',
    ZodIdValidator(),
    ZodBodyValidator(RestoreBodySchema),
    async (req, res) => {
      const { to } = req.body as z.infer<typeof RestoreBodySchema>;
      res.json(await req.app.schedules.restore(Number(req.params.id), req.user!.id, to));
    },
  );

  router.post(
    '/:id/plan',
    ZodIdValidator(),
    ZodBodyValidator(ApplyPlanBodySchema),
    async (req, res) => {
      const body = req.body as ApplyPlanRequest;
      res.json(await req.app.schedules.applyPlan(Number(req.params.id), req.user!.id, body));
    },
  );

  // What happened in the linked Race session (Docs/Specs/schedule-actuals.md §2): members only.
  router.get('/:id/actuals', ZodIdValidator(), async (req, res) => {
    res.json(await req.app.scheduleActuals.actualsFor(Number(req.params.id), req.user!.id));
  });

  router.get('/:id/link/sessions', ZodIdValidator(), async (req, res) => {
    res.json(await req.app.schedules.linkSessions(Number(req.params.id), req.user!.id));
  });

  router.put('/:id/link', ZodIdValidator(), ZodBodyValidator(LinkBodySchema), async (req, res) => {
    const body = req.body as ScheduleLinkRequest;
    res.json(await req.app.schedules.link(Number(req.params.id), req.user!.id, body));
  });

  router.delete('/:id/link', ZodIdValidator(), async (req, res) => {
    res.json(await req.app.schedules.unlink(Number(req.params.id), req.user!.id));
  });

  router.post('/:id/go-live', ZodIdValidator(), async (req, res) => {
    res.json(await req.app.schedules.goLive(Number(req.params.id), req.user!.id));
  });

  router.post(
    '/:id/end-race',
    ZodIdValidator(),
    ZodBodyValidator(EndRaceBodySchema),
    async (req, res) => {
      const { name } = req.body as z.infer<typeof EndRaceBodySchema>;
      res.json(await req.app.schedules.endRace(Number(req.params.id), req.user!.id, name));
    },
  );

  router.get(
    '/:id/changes',
    ZodIdValidator(),
    ZodQueryValidator(ScheduleChangesQuerySchema),
    async (req, res) => {
      const { before, after, limit } = req.query as unknown as z.infer<
        typeof ScheduleChangesQuerySchema
      >;
      res.json(
        await req.app.schedules.changes(
          Number(req.params.id),
          req.user!.id,
          { before, after },
          limit,
        ),
      );
    },
  );

  return router;
}
