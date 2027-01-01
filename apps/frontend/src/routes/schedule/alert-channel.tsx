import type { ScheduleAlertsStatus } from '@iracing-engineer/types';
import { useSignal, useSignalEffect } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { DiscordBot, discordError } from '@/models/discord-bot.model';
import { sendScheduleTest } from '@/services/schedules.service';
import type { ScheduleSetup } from '@/models/schedule-setup.model';

const newBot = () => new DiscordBot();

/**
 * The owner's choice of where alerts post (Docs/Specs/discord-schedule-alerts.md §2), from their own bot's servers.
 * Saved as soon as it is picked: it is not part of the setup draft.
 */
export function AlertChannel({
  setup,
  modelFor = newBot,
  sendTest = sendScheduleTest,
}: {
  setup: ScheduleSetup;
  modelFor?: () => DiscordBot;
  sendTest?: typeof sendScheduleTest;
}) {
  const bot = useMemo(modelFor, [modelFor]);
  const saved: ScheduleAlertsStatus['channel'] = setup.alerts.value?.channel ?? null;
  const guildId = useSignal(saved?.guildId ?? '');
  const error = useSignal<string | null>(null);
  const tested = useSignal(false);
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
    tested.value = false;
  };
  const test = async () => {
    tested.value = false;
    try {
      await sendTest(setup.id);
      error.value = null;
      tested.value = true;
    } catch (err) {
      error.value = discordError(err);
    }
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
          {saved && saved.guildId === guildId.value && (
            <button type="button" class={`${KEY} self-start`} onClick={() => void test()}>
              Send test
            </button>
          )}
          {tested.value && (
            <p role="status" class="m-0 text-xs text-text-muted">
              Sent. Press Confirm on it in Discord to check that buttons work.
            </p>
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
