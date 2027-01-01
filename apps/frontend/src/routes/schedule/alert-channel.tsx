import type { ScheduleAlertsStatus } from '@iracing-engineer/types';
import { useSignal, useSignalEffect } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { INPUT } from '@/components/camera/camera-controls';
import { DiscordBot } from '@/models/discord-bot.model';
import type { ScheduleSetup } from '@/models/schedule-setup.model';

const newBot = () => new DiscordBot();

/**
 * The owner's choice of where alerts post (Docs/Specs/discord-schedule-alerts.md §2), from their own bot's servers.
 * Saved as soon as it is picked: it is not part of the setup draft.
 */
export function AlertChannel({
  setup,
  modelFor = newBot,
}: {
  setup: ScheduleSetup;
  modelFor?: () => DiscordBot;
}) {
  const bot = useMemo(modelFor, [modelFor]);
  const saved: ScheduleAlertsStatus['channel'] = setup.alerts.value?.channel ?? null;
  const guildId = useSignal(saved?.guildId ?? '');
  const error = useSignal<string | null>(null);
  useEffect(() => void bot.load(), [bot]);
  useSignalEffect(() => {
    if (bot.state.value !== 'ready') return;
    void bot.loadGuilds();
    if (guildId.peek()) void bot.loadChannels(guildId.peek());
  });

  const save = async (channelId: string) => {
    const outcome = await setup.setChannel(
      channelId ? { guildId: guildId.value, channelId } : null,
    );
    error.value = outcome.ok ? null : outcome.message;
  };
  const state = bot.state.value;
  if (state === 'loading') return null;

  return (
    <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
      <legend class="mb-1 p-0 text-sm font-bold">Alert channel</legend>
      {state !== 'ready' ? (
        <p class="m-0 text-xs text-text-muted">
          {state === 'off' ? (
            'Discord is not set up on this server.'
          ) : state === 'none' ? (
            <>
              <a href="/preferences/discord">Connect a Discord bot</a> to send alerts.
            </>
          ) : (
            bot.error.value
          )}
        </p>
      ) : (
        <>
          <select
            class={INPUT}
            aria-label="Discord server"
            value={guildId.value}
            onChange={(e) => {
              guildId.value = e.currentTarget.value;
              if (guildId.value) void bot.loadChannels(guildId.value);
              else void save('');
            }}
          >
            <option value="">No alerts</option>
            {bot.guilds.value?.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          {guildId.value && (
            <select
              class={INPUT}
              aria-label="Discord channel"
              value={saved?.guildId === guildId.value ? saved.channelId : ''}
              onChange={(e) => void save(e.currentTarget.value)}
            >
              <option value="">Pick a channel</option>
              {bot.channels.value?.map((c) => (
                <option key={c.id} value={c.id}>
                  #{c.name}
                </option>
              ))}
            </select>
          )}
        </>
      )}
      {error.value && (
        <p role="alert" class="m-0 text-xs text-danger-500">
          {error}
        </p>
      )}
    </fieldset>
  );
}
