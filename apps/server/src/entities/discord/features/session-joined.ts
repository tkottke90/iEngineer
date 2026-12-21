import type { NamespacedLogger } from '@tkottke90/logger';
import type { SessionEvent } from '@iracing-engineer/types';
import type { DiscordBotsDao } from '../../../dao/discord-bots.dao.js';
import type { SessionMembership } from '../../session-membership.js';
import type { DiscordBots } from '../bots.js';

// "Joined a session" (Docs/Specs/discord-core.md §3): when the server binds a user to a live session, by their racing
// PC or their iRacing account, their bot posts it in their chosen channel. Every session type, labelled. It proves the
// core can post; later features post the same way.

export interface SessionJoinedDeps {
  bots: Pick<DiscordBots, 'botOf' | 'posted' | 'report'>;
  dao: Pick<DiscordBotsDao, 'claimSessionNotice'>;
  membership: Pick<SessionMembership, 'onJoined'>;
  /** The live session's latest session info, or null. */
  sessionInfoOf: (sessionKey: string) => SessionEvent | null;
  /** The name other users see for this user, or null when unknown. */
  nameOf: (userId: number) => Promise<string | null>;
  logger: NamespacedLogger;
  clock?: () => Date;
}

/** Subscribes the notice to session joins. Returns an unsubscribe. */
export function registerSessionJoined(deps: SessionJoinedDeps): () => void {
  // Joins arrive on the live path: the post is queued, never awaited there.
  return deps.membership.onJoined((joined) => {
    void announce(deps, joined).catch((err: unknown) => {
      deps.logger.warn('Announcing a session join failed', {
        userId: joined.userId,
        error: String(err),
      });
    });
  });
}

async function announce(
  deps: SessionJoinedDeps,
  joined: { sessionKey: string; userId: number; carIdx: number | null },
): Promise<void> {
  const bot = await deps.bots.botOf(joined.userId);
  if (!bot?.destination || bot.tokenRejected) return;
  // Claimed before posting: a restart mid-session finds the claim and stays quiet.
  if (!(await deps.dao.claimSessionNotice(joined.userId, joined.sessionKey))) return;

  const info = deps.sessionInfoOf(joined.sessionKey);
  const car =
    info?.drivers?.find((d) => d.car_idx === joined.carIdx)?.car_screen_name ??
    (joined.carIdx !== null && joined.carIdx === info?.player_car_idx
      ? info.player_car_name
      : undefined);
  const content = sessionJoinedText({
    name: (await deps.nameOf(joined.userId)) ?? 'Someone',
    sessionType: info?.session_type,
    track: info?.track_display_name ?? info?.track_name,
    car,
    at: (deps.clock ?? (() => new Date()))(),
  });
  try {
    await bot.api.createMessage(bot.destination.channelId, {
      content,
      allowed_mentions: { parse: [] },
    });
    await deps.bots.posted(bot);
  } catch (err) {
    await deps.bots.report(bot, err);
  }
}

/**
 * "**Jordan Hayes** joined **Qualifying** · Sebring International Raceway · Porsche 911 GT3 R (992) · <t:…:t>". A detail
 * the session does not give is left out, never guessed. The time renders in each reader's own zone.
 */
export function sessionJoinedText(parts: {
  name: string;
  sessionType?: string | null;
  track?: string | null;
  car?: string | null;
  at: Date;
}): string {
  const session =
    parts.sessionType && parts.sessionType !== 'unknown'
      ? `**${escape(parts.sessionType)}**`
      : 'a session';
  return [
    `**${escape(parts.name)}** joined ${session}`,
    parts.track && escape(parts.track),
    parts.car && escape(parts.car),
    `<t:${Math.floor(parts.at.getTime() / 1000)}:t>`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Discord markdown in a name or a track is shown as written, not as formatting. */
function escape(text: string): string {
  return text.replace(/([\\*_~`|>])/g, '\\$1');
}
