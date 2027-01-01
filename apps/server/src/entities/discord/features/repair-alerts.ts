import { sameStop, type ActualStop, type ScheduleActuals } from '@iracing-engineer/types';
import {
  ButtonStyle,
  ComponentType,
  InteractionResponseType,
  type APIInteractionResponse,
  type RESTPostAPIChannelMessageJSONBody,
} from 'discord-api-types/v10';
import type { UserDao } from '../../../dao/users.dao.js';
import { isScheduleError } from '../../../errors/schedule-error.js';
import type { ScheduleActualsService } from '../../schedules/actuals-service.js';
import { ephemeral, type ComponentContext, type DiscordFeatures } from '../features.js';

// The repair question, its buttons and the finish (Docs/Specs/discord-repair-alerts.md §2, §3). No message pings.

export const REPAIR_PREFIX = 'repair';

const stamp = (iso: string) => `<t:${Math.floor(Date.parse(iso) / 1000)}:t>`;
const minutes = (stop: ActualStop) => Math.max(1, Math.round(stop.durationS / 60));

/** The question as it stands: its buttons until someone has answered, in Discord or on the web. */
export function repairQuestion(
  scheduleId: number,
  scheduleName: string,
  stop: ActualStop,
): RESTPostAPIChannelMessageJSONBody {
  const question =
    stop.exitedAt === null
      ? `The car has been stopped ${minutes(stop)} min with a suspected repair. Is it one?`
      : `A suspected repair: ${minutes(stop)} min in the pits. Was it one?`;
  const answer = stop.manual
    ? `\nMarked ${stop.repair ? 'a repair' : 'not a repair'} by ${stop.manual.by} at ${stamp(stop.manual.at)}`
    : '';
  const button = (label: string, style: ButtonStyle, value: 'y' | 'n') => ({
    type: ComponentType.Button as const,
    style: style as ButtonStyle.Success | ButtonStyle.Secondary,
    label,
    custom_id: `${REPAIR_PREFIX}:${scheduleId}:${Date.parse(stop.enteredAt)}:${value}`,
  });
  return {
    content: `${question} · ${scheduleName}${answer}`,
    allowed_mentions: { parse: [] },
    components: stop.manual
      ? []
      : [
          {
            type: ComponentType.ActionRow,
            components: [
              button('Repair', ButtonStyle.Success, 'y'),
              button('Not a repair', ButtonStyle.Secondary, 'n'),
            ],
          },
        ],
  };
}

export function repairFinished(
  scheduleName: string,
  stop: ActualStop,
): RESTPostAPIChannelMessageJSONBody {
  return {
    content: `Repair finished: ${minutes(stop)} min in the pits. · ${scheduleName}`,
    allowed_mentions: { parse: [] },
  };
}

export interface RepairButtonDeps {
  features: Pick<DiscordFeatures, 'onComponent'>;
  users: Pick<UserDao, 'discordOf'>;
  scheduleOf: (id: number) => Promise<{
    ownerId: number;
    name: string;
    memberIds: number[];
  } | null>;
  actuals: Pick<ScheduleActualsService, 'actualsFor' | 'correct'>;
}

/** Any member who has connected Discord may answer (N12); the answer is the web app's own correction (N13). */
export function registerRepairButtons(deps: RepairButtonDeps): void {
  deps.features.onComponent(
    REPAIR_PREFIX,
    async ({ bot, clicker, data }: ComponentContext): Promise<APIInteractionResponse> => {
      const [id, entered, value] = data.split(':');
      const scheduleId = Number(id);
      const schedule = Number.isInteger(scheduleId) ? await deps.scheduleOf(scheduleId) : null;
      // A bot only ever acts on its owner's schedules.
      if (!schedule || schedule.ownerId !== bot.userId || (value !== 'y' && value !== 'n')) {
        return ephemeral('This button no longer works.');
      }
      const accounts = await deps.users.discordOf(schedule.memberIds);
      const userId = [...accounts].find(([, a]) => a.id === clicker.id)?.[0];
      if (userId === undefined) {
        return ephemeral(
          'Connect your Discord account in iEngineer (Preferences, Discord) to answer.',
        );
      }
      try {
        const at = new Date(Number(entered)).toISOString();
        const find = (a: ScheduleActuals) => a.stops.find((s) => sameStop(s.enteredAt, at));
        const stop = find(await deps.actuals.actualsFor(scheduleId, userId));
        if (!stop) return ephemeral('That stop is no longer on record.');
        if (stop.manual) return ephemeral(`Already marked by ${stop.manual.by}.`);
        const after = find(
          await deps.actuals.correct(
            scheduleId,
            userId,
            { target: 'stop', key: stop.enteredAt, field: 'repair' },
            value === 'y',
            { onlyUnanswered: true },
          ),
        );
        const body = repairQuestion(scheduleId, schedule.name, after ?? stop);
        return {
          type: InteractionResponseType.UpdateMessage,
          data: { content: body.content, components: [], allowed_mentions: { parse: [] } },
        };
      } catch (err) {
        // A finished race refuses changes, as on the web.
        if (isScheduleError(err)) return ephemeral(err.message);
        throw err;
      }
    },
  );
}
