import { Router, type RequestHandler } from 'express';
import {
  ACTUAL_STOP_KINDS,
  CANDIDATE_KINDS,
  CORRECTION_FIELDS,
  CORRECTION_TARGET_OF,
  CORRECTION_TARGETS,
  HAND_SET_STATUSES,
  SUGGESTION_KINDS,
  POSITION_ROLES,
  type ApplyPlanRequest,
  type CorrectionField,
  type FairShareOptOutRequest,
  type PinWrite,
  type ReplanRequest,
  type MySchedulePatch,
  type ScheduleChannelRequest,
  type ScheduleCorrectionKey,
  type ScheduleCorrectionRequest,
  type ScheduleLinkRequest,
  type PositionWrite,
  type ScheduleSettingsPatch,
} from '@iracing-engineer/types';
import { z } from 'zod';
import { ScheduleError } from '../errors/schedule-error.js';
import { DiscordError } from '../errors/discord-error.js';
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

// A correction (Docs/Specs/schedule-corrections.md §1): a stint or a period by a stint's number, a stop by its entry
// time, and a field that target has.
const correctionKey = z.strictObject({
  target: z.enum(CORRECTION_TARGETS),
  key: z.string().min(1).max(64),
  field: z.enum(CORRECTION_FIELDS),
});
const stopKey = z.iso.datetime({ offset: true });
const memberId = z.number().int().positive();
const CORRECTION_VALUES: Record<CorrectionField, z.ZodType> = {
  driver: memberId,
  spotter: memberId,
  start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }),
  slot: z.number().int().positive(),
  kind: z.enum(ACTUAL_STOP_KINDS),
  repair: z.boolean(),
};

function checkCorrectionKey(c: ScheduleCorrectionKey, ctx: z.RefinementCtx): void {
  if (CORRECTION_TARGET_OF[c.field] !== c.target) {
    ctx.addIssue({ code: 'custom', path: ['field'], message: `A ${c.target} has no ${c.field}` });
  }
  const keyOk = c.target === 'stop' ? stopKey.safeParse(c.key).success : /^\d{1,9}$/.test(c.key);
  if (!keyOk) ctx.addIssue({ code: 'custom', path: ['key'], message: `Not a ${c.target}'s key` });
}

export const CorrectionKeySchema = correctionKey.superRefine(checkCorrectionKey);
export const CorrectionBodySchema = correctionKey
  .extend({ value: z.unknown() })
  .superRefine((c, ctx) => {
    checkCorrectionKey(c, ctx);
    if (!CORRECTION_VALUES[c.field].safeParse(c.value).success) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: `Not a ${c.field} value` });
    }
  });

const snowflake = z.string().regex(/^\d{17,20}$/, 'Not a Discord id');
export const ChannelBodySchema = z.strictObject({
  destination: z.strictObject({ guildId: snowflake, channelId: snowflake }).nullable(),
});

export const FairShareBodySchema = z.strictObject({ optOut: z.boolean() });
export const PinBodySchema = z.strictObject({ pinned: z.boolean() });
const PinParams = z.object({
  id: z.coerce.number().int(),
  slotNo: z.coerce.number().int().min(1).max(10_000),
});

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

/** The most slots a re-timed plan may hold: far more than any race the limits allow. */
const MAX_REPLAN_SLOTS = 1_000;

export const ReplanBodySchema = z.strictObject({
  suggestion: z.enum(SUGGESTION_KINDS),
  basedOn: z.string().regex(/^\d{1,19}$/),
  slots: z
    .array(
      z.strictObject({
        n: z.number().int().min(1),
        startMin: z.number().finite(),
        endMin: z.number().finite(),
      }),
    )
    .min(1)
    .max(MAX_REPLAN_SLOTS),
  positions: z
    .array(
      z.strictObject({
        slotNo: z.number().int().min(1),
        role: z.enum(POSITION_ROLES),
        userId: z.number().int().min(1).nullable(),
      }),
    )
    .max(MAX_PLAN_POSITIONS),
}) satisfies z.ZodType<ReplanRequest>;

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
  // The alert channel (Docs/Specs/discord-schedule-alerts.md §2): the owner's, checked with their bot.
  router.put(
    '/:id/discord',
    ZodIdValidator(),
    ZodBodyValidator(ChannelBodySchema),
    async (req, res) => {
      const id = Number(req.params.id);
      const userId = req.user!.id;
      const { destination } = req.body as ScheduleChannelRequest;
      if (destination) {
        const current = await req.app.schedules.get(id, userId);
        // The bot checked is the caller's own, so only someone who may set the channel gets that far.
        if (current.can.editSetup) {
          if (!req.app.discord)
            throw new DiscordError('off', 'Discord is not set up on this server');
          await req.app.discord.bots.assertPostable(
            userId,
            destination.guildId,
            destination.channelId,
          );
        }
      }
      res.json(await req.app.schedules.setDiscordChannel(id, userId, destination));
    },
  );

  // A test to the schedule's own channel: choosing it does not show whether the bot may post there.
  router.post('/:id/discord/test', ZodIdValidator(), async (req, res) => {
    const id = Number(req.params.id);
    const userId = req.user!.id;
    const current = await req.app.schedules.get(id, userId);
    if (!current.can.editSetup) {
      throw new ScheduleError('forbidden', 'Only the schedule’s owner can do that');
    }
    if (!req.app.discord) throw new DiscordError('off', 'Discord is not set up on this server');
    const { channel } = await req.app.scheduleAlertStatus.statusFor(id, userId);
    if (!channel) throw new ScheduleError('invalid', 'Choose an alert channel first');
    await req.app.discord.testMessage.send(userId, channel.channelId);
    res.status(204).end();
  });

  router.get('/:id/alerts', ZodIdValidator(), async (req, res) => {
    res.json(await req.app.scheduleAlertStatus.statusFor(Number(req.params.id), req.user!.id));
  });

  router.get('/:id/actuals', ZodIdValidator(), async (req, res) => {
    res.json(await req.app.scheduleActuals.actualsFor(Number(req.params.id), req.user!.id));
  });

  // The plan re-projected from what happened (Docs/Specs/schedule-forecast.md §2): members only.
  router.get('/:id/forecast', ZodIdValidator(), async (req, res) => {
    res.json(await req.app.scheduleForecast.forecastFor(Number(req.params.id), req.user!.id));
  });

  // Apply a way to adjust (A14, Docs/Specs/schedule-replan.md §3): any member, while Live.
  router.post(
    '/:id/replan',
    ZodIdValidator(),
    ZodBodyValidator(ReplanBodySchema),
    async (req, res) => {
      const body = req.body as ReplanRequest;
      res.json(await req.app.schedules.replan(Number(req.params.id), req.user!.id, body));
    },
  );

  // Pin or unpin a slot (A2, Docs/Specs/schedule-locks-pins.md §2): any member, until Completed.
  router.put(
    '/:id/pins/:slotNo',
    ZodParamValidator(PinParams),
    ZodBodyValidator(PinBodySchema),
    async (req, res) => {
      const { id, slotNo } = req.params as unknown as z.infer<typeof PinParams>;
      const { pinned } = req.body as PinWrite;
      res.json(await req.app.schedules.setPin(id, req.user!.id, slotNo, pinned));
    },
  );

  // A driver out of the fair share, or back in (F5): any member, until Completed.
  router.put(
    '/:id/members/:userId/fair-share',
    ZodParamValidator(MemberParams),
    ZodBodyValidator(FairShareBodySchema),
    async (req, res) => {
      const { id, userId } = req.params as unknown as z.infer<typeof MemberParams>;
      const { optOut } = req.body as FairShareOptOutRequest;
      res.json(await req.app.schedules.setFairShareOptOut(id, req.user!.id, userId, optOut));
    },
  );

  // Hand corrections of the actuals (Docs/Specs/schedule-corrections.md §2): any member, until Completed. Each
  // answers the actuals with it applied.
  router.put(
    '/:id/corrections',
    ZodIdValidator(),
    ZodBodyValidator(CorrectionBodySchema),
    async (req, res) => {
      const { value, ...key } = req.body as ScheduleCorrectionRequest;
      res.json(
        await req.app.scheduleActuals.correct(Number(req.params.id), req.user!.id, key, value),
      );
    },
  );

  router.delete(
    '/:id/corrections',
    ZodIdValidator(),
    ZodBodyValidator(CorrectionKeySchema),
    async (req, res) => {
      const key = req.body as ScheduleCorrectionKey;
      res.json(
        await req.app.scheduleActuals.correct(Number(req.params.id), req.user!.id, key, null),
      );
    },
  );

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
