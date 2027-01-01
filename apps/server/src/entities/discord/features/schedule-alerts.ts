import {
  ButtonStyle,
  ComponentType,
  InteractionResponseType,
  type APIInteractionResponse,
  type RESTPostAPIChannelMessageJSONBody,
} from 'discord-api-types/v10';
import type { AlertKind, ScheduleAlertsDao } from '../../../dao/schedule-alerts.dao.js';
import type { UserDao } from '../../../dao/users.dao.js';
import { ephemeral, type ComponentContext, type DiscordFeatures } from '../features.js';

// The turn alerts' messages and their "I'm ready" button (Docs/Specs/discord-schedule-alerts.md §4). The runner that
// decides when to post them is `entities/schedules/alert-runner.ts`.

export const SCHEDULE_PREFIX = 'schedule';

export interface AlertMessage {
  alertId: number;
  kind: AlertKind;
  scheduleName: string;
  member: { name: string; discordId: string | null };
  /** The driver handing over, by name. */
  from: string | null;
  start: number;
  /** A handover counted in laps to the stop. */
  box: boolean;
  /** When held times date from, if the car's telemetry is missing. */
  staleSince: Date | null;
}

const stamp = (ms: number, style: 't' | 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`;

function textOf(m: AlertMessage): string {
  const who = m.member.discordId ? `<@${m.member.discordId}>` : m.member.name;
  const when = `${stamp(m.start, 'R')}, at ${stamp(m.start, 't')}`;
  const takeOver = m.from ? `you take over from ${m.from}` : 'you are up';
  const text =
    m.kind === 'turn'
      ? `${who} you’re driving ${when}`
      : m.kind === 'early_pit'
        ? `${who} the car is in the pits, you may be up`
        : m.box
          ? `${who} box in about 2 laps: ${takeOver}`
          : `${who} ${takeOver} ${when}`;
  const stale = m.staleSince ? `\nBased on data from ${stamp(m.staleSince.getTime(), 't')}.` : '';
  return `${text} · ${m.scheduleName}${stale}`;
}

/** The message as posted: it pings only the addressed member, and only a linked one gets the button. */
export function alertMessage(m: AlertMessage): RESTPostAPIChannelMessageJSONBody {
  const { discordId } = m.member;
  return {
    content: textOf(m),
    allowed_mentions: discordId ? { users: [discordId] } : { parse: [] },
    components: discordId
      ? [
          {
            type: ComponentType.ActionRow,
            components: [
              {
                type: ComponentType.Button,
                style: ButtonStyle.Success,
                label: 'I’m ready',
                custom_id: `${SCHEDULE_PREFIX}:${m.alertId}`,
              },
            ],
          },
        ]
      : [],
  };
}

export const acknowledgedLine = (name: string, at: Date) =>
  `✓ Acknowledged by ${name} at ${stamp(at.getTime(), 't')}`;

export interface AlertButtonDeps {
  features: Pick<DiscordFeatures, 'onComponent'>;
  alerts: Pick<ScheduleAlertsDao, 'findById' | 'ack'>;
  users: Pick<UserDao, 'discordOf'>;
  ownerOf: (scheduleId: number) => Promise<number | null>;
  acknowledged: (scheduleId: number) => void;
  clock?: () => Date;
}

/** Only the addressed member's press counts (N10). */
export function registerAlertButton(deps: AlertButtonDeps): void {
  const clock = deps.clock ?? (() => new Date());
  deps.features.onComponent(
    SCHEDULE_PREFIX,
    async ({
      bot,
      clicker,
      data,
      interaction,
    }: ComponentContext): Promise<APIInteractionResponse> => {
      const id = Number(data);
      const alert = Number.isInteger(id) ? await deps.alerts.findById(id) : null;
      // A bot only ever acts on its owner's schedules: another's could post this custom_id too.
      if (!alert || (await deps.ownerOf(alert.scheduleId)) !== bot.userId) {
        return ephemeral('This button no longer works.');
      }
      if (alert.replacedAt) return ephemeral('This alert was replaced.');
      const account = (await deps.users.discordOf([alert.userId])).get(alert.userId);
      if (account?.id !== clicker.id) {
        return ephemeral(`This one is for ${account?.name ?? 'someone else'}.`);
      }
      const at = clock();
      if (!(await deps.alerts.ack(alert.id, at))) return ephemeral('Already acknowledged.');
      deps.acknowledged(alert.scheduleId);
      return {
        type: InteractionResponseType.UpdateMessage,
        data: {
          content: `${interaction.message.content}\n${acknowledgedLine(clicker.name, at)}`,
          components: [],
          allowed_mentions: { parse: [] },
        },
      };
    },
  );
}
