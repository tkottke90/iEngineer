import type { RESTPostAPIChannelMessageJSONBody } from 'discord-api-types/v10';
import type { News, NewsItem } from '../../../utils/plan-updates.utils.js';

// The one "Plan update" message (Docs/Specs/discord-plan-alerts.md §3). It has no button: it asks for nothing.

/** Discord's limit on a message's text. */
const CONTENT_MAX = 2000;

export interface PlanMember {
  name: string;
  discordId: string | null;
}

const at = (ms: number | null) => (ms === null ? '' : ` (<t:${Math.floor(ms / 1000)}:t>)`);
const verb = { driver: 'driving', spotter: 'spotting' } as const;

/** One member's news as phrases; a slot swapped for another reads as one move. */
function phrases(items: readonly NewsItem[]): string[] {
  const left = [...items];
  const out: string[] = [];
  while (left.length > 0) {
    const item = left.shift()!;
    if (item.type === 'short') {
      const when = item.race ? 'on course for' : 'planned for';
      out.push(`short of fair share: ${when} ${item.laps} of ${item.needed} laps`);
    } else if (item.type === 'moved') {
      out.push(`${verb[item.role]} slot ${item.slotNo}${at(item.from)} now${at(item.to)}`);
    } else if (item.type === 'lost') {
      const index = left.findIndex((i) => i.type === 'gained' && i.role === item.role);
      const gained = index === -1 ? null : left.splice(index, 1)[0];
      out.push(
        gained?.type === 'gained'
          ? `${verb[item.role]} slot ${item.slotNo}${at(item.start)} → slot ${gained.slotNo}${at(gained.start)}`
          : `no longer ${verb[item.role]} slot ${item.slotNo}${at(item.start)}`,
      );
    } else {
      const index = left.findIndex((i) => i.type === 'lost' && i.role === item.role);
      const lost = index === -1 ? null : left.splice(index, 1)[0];
      out.push(
        lost?.type === 'lost'
          ? `${verb[item.role]} slot ${lost.slotNo}${at(lost.start)} → slot ${item.slotNo}${at(item.start)}`
          : `now ${verb[item.role]} slot ${item.slotNo}${at(item.start)}`,
      );
    }
  }
  return out;
}

/** A stop shorter than this is an ordinary one: the drift says more than the stop does. */
const STOPPED_MIN = 2;

function offLine({ driftMin, stoppedMin }: NonNullable<News['off']>): string {
  const what =
    stoppedMin !== null && (stoppedMin >= STOPPED_MIN || !driftMin)
      ? `car stopped for ${stoppedMin} min`
      : driftMin
        ? `${Math.abs(driftMin)} min ${driftMin > 0 ? 'behind' : 'ahead'}`
        : null;
  return `Off plan${what ? `: ${what}` : ''}. Ways to adjust are in the live view.`;
}

export function planUpdateMessage(
  news: News,
  scheduleName: string,
  memberOf: (userId: number) => PlanMember,
): RESTPostAPIChannelMessageJSONBody {
  const head = [`Plan update · ${scheduleName}`, ...(news.off ? [offLine(news.off)] : [])];
  const lines = news.members.map(({ userId, items }) => {
    const { name, discordId } = memberOf(userId);
    const who = discordId ? `<@${discordId}>` : name;
    return { discordId, text: `${who} ${phrases(items).join('; ')}` };
  });
  const more = (n: number) => `…and ${n} more, see the schedule page.`;
  let content = head.join('\n');
  let shown = 0;
  for (const line of lines) {
    const rest = lines.length - shown - 1;
    const tail = rest > 0 ? more(rest).length + 1 : 0;
    if (content.length + line.text.length + 1 + tail > CONTENT_MAX) break;
    content += `\n${line.text}`;
    shown += 1;
  }
  if (shown < lines.length) content += `\n${more(lines.length - shown)}`;
  // Only those whose line is shown are pinged.
  const users = lines.slice(0, shown).flatMap((l) => (l.discordId ? [l.discordId] : []));
  return { content, allowed_mentions: { parse: [], users } };
}
