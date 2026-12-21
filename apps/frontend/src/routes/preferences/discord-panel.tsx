import type { DiscordBotStatus } from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import { batch, useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { INPUT, KEY, TOUCH_KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog } from '@/components/dialog';
import type { DiscordBot } from '@/models/discord-bot.model';
import { copyText } from '@/utilities/clipboard';

// The caller's own Discord bot, set up in steps (Docs/Specs/discord-core.md §1): the token, the interactions endpoint,
// the install link, and where notifications go. An owner setup screen: reachable on a phone, not designed for it (M7).

const PORTAL = 'https://discord.com/developers/applications';

export function DiscordPanel({ model }: { model: DiscordBot }) {
  useEffect(() => void model.load(), [model]);
  const state = model.state.value;

  if (state === 'loading') return <p class="m-0 text-sm text-text-muted">Loading…</p>;
  if (state === 'off') {
    return (
      <p class="m-0 text-sm text-text-muted">
        Discord is not set up on this server. Its administrator turns it on with{' '}
        <code>discord.secretKey</code> in the server's config.
      </p>
    );
  }
  if (state === 'error') {
    return (
      <div class="flex flex-col items-start gap-2">
        <p role="alert" class="m-0 text-sm text-danger-500">
          {model.error}
        </p>
        <button type="button" class={KEY} onClick={() => void model.load()}>
          Retry
        </button>
      </div>
    );
  }
  const status = model.status.value;
  if (state === 'none' || !status) return <TokenStep model={model} />;
  return (
    <div class="flex flex-col gap-4">
      <BotStep model={model} status={status} />
      <EndpointStep status={status} />
      <InstallStep status={status} />
      <DestinationStep model={model} status={status} />
      <TestStep model={model} status={status} />
    </div>
  );
}

function Step({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <section aria-label={title} class="flex flex-col gap-2 border-t border-border pt-3">
      <h3 class="m-0 text-sm font-bold">{title}</h3>
      {children}
    </section>
  );
}

/** The token form: connecting a bot, or replacing its token. The token is never shown again. */
function TokenStep({ model, onDone }: { model: DiscordBot; onDone?: () => void }) {
  const token = useSignal('');
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);
  const replacing = onDone !== undefined;
  return (
    <form
      aria-label={replacing ? 'Replace the bot token' : 'Connect a bot'}
      class="flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        batch(() => {
          busy.value = true;
          error.value = null;
        });
        const outcome = await model.connect(token.value.trim());
        batch(() => {
          busy.value = false;
          if (outcome.ok) token.value = '';
          else error.value = outcome.message;
        });
        if (outcome.ok) onDone?.();
      }}
    >
      {!replacing && (
        <p class="m-0 text-sm">
          Create an application in the{' '}
          <a class="text-brand-500" href={PORTAL} target="_blank" rel="noreferrer">
            Discord developer portal
          </a>
          , then copy its bot token (Bot → Reset Token) and paste it here. Only the token is needed:
          the rest comes from Discord.
        </p>
      )}
      <label class="flex flex-col gap-1 text-sm">
        Bot token
        <input
          class={INPUT}
          type="password"
          autocomplete="off"
          value={token}
          onInput={(e) => (token.value = e.currentTarget.value)}
        />
      </label>
      {error.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {error}
        </p>
      )}
      <div class="flex gap-2">
        <button type="submit" class={TOUCH_KEY} disabled={busy.value || token.value.trim() === ''}>
          {busy.value ? 'Checking…' : replacing ? 'Replace' : 'Connect'}
        </button>
        {replacing && (
          <button type="button" class={TOUCH_KEY} onClick={onDone}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

function BotStep({ model, status }: { model: DiscordBot; status: DiscordBotStatus }) {
  const replacing = useSignal(false);
  const confirming = useSignal(false);
  return (
    <Step title="1. Bot">
      <p class="m-0 text-sm">
        <strong>{status.name}</strong>
        <span class="text-text-muted"> · token set</span>
      </p>
      {status.tokenRejectedAt && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          Discord refused the bot token. Replace it with a new one from the developer portal.
        </p>
      )}
      {replacing.value ? (
        <TokenStep model={model} onDone={() => (replacing.value = false)} />
      ) : (
        <div class="flex gap-2">
          <button type="button" class={TOUCH_KEY} onClick={() => (replacing.value = true)}>
            Replace token
          </button>
          <button type="button" class={TOUCH_KEY} onClick={() => (confirming.value = true)}>
            Disconnect
          </button>
        </div>
      )}
      {confirming.value && (
        <ConfirmDialog
          title="Disconnect the bot?"
          confirmLabel="Disconnect"
          pendingLabel="Disconnecting…"
          onConfirm={() => model.disconnect()}
          onClose={() => (confirming.value = false)}
        >
          iEngineer forgets {status.name}'s token and stops posting. The application stays in your
          Discord account.
        </ConfirmDialog>
      )}
    </Step>
  );
}

function EndpointStep({ status }: { status: DiscordBotStatus }) {
  return (
    <Step title="2. Interactions endpoint">
      {status.endpointUrl ? (
        <>
          <p class="m-0 text-sm">
            In the developer portal, paste this as the application's Interactions Endpoint URL
            (General Information), then save.
          </p>
          <CopyValue label="endpoint URL" value={status.endpointUrl} />
          <p class="m-0 text-sm" data-state={status.endpointVerifiedAt ? 'on' : 'off'}>
            {status.endpointVerifiedAt
              ? 'Discord reached the endpoint.'
              : 'Waiting for Discord to reach it.'}
          </p>
        </>
      ) : (
        <p class="m-0 text-sm text-text-muted">
          This server has no public address (<code>api.publicUrl</code>), so Discord cannot reach
          it: the bot can post, but its buttons will not work.
        </p>
      )}
    </Step>
  );
}

function InstallStep({ status }: { status: DiscordBotStatus }) {
  return (
    <Step title="3. Install">
      <p class="m-0 text-sm">
        <a class="text-brand-500" href={status.installUrl} target="_blank" rel="noreferrer">
          Install {status.name} in a Discord server
        </a>{' '}
        you manage. It asks to view channels and send messages.
      </p>
      <CopyValue label="install link" value={status.installUrl} />
    </Step>
  );
}

function DestinationStep({ model, status }: { model: DiscordBot; status: DiscordBotStatus }) {
  const guildId = useSignal(status.destination?.guildId ?? '');
  const channelId = useSignal(status.destination?.channelId ?? '');
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);
  const saved = useSignal(false);
  useEffect(() => {
    void model.loadGuilds().then((outcome) => {
      if (!outcome.ok) error.value = outcome.message;
    });
    if (status.destination) void model.loadChannels(status.destination.guildId);
    // Loaded once per bot: a new token is a new bot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, status.applicationId]);
  const guilds = model.guilds.value;
  const channels = model.channels.value;

  return (
    <Step title="4. Where notifications go">
      {guilds && guilds.length === 0 ? (
        <p class="m-0 text-sm text-text-muted">
          The bot is in no server yet: install it first, then come back.
        </p>
      ) : (
        <form
          aria-label="Where notifications go"
          class="flex flex-col gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            batch(() => {
              busy.value = true;
              error.value = null;
              saved.value = false;
            });
            const outcome = await model.setDestination(guildId.value, channelId.value);
            batch(() => {
              busy.value = false;
              if (outcome.ok) saved.value = true;
              else error.value = outcome.message;
            });
          }}
        >
          <label class="flex flex-col gap-1 text-sm">
            Server
            <select
              class={INPUT}
              value={guildId.value}
              disabled={!guilds}
              onChange={(e) => {
                batch(() => {
                  guildId.value = e.currentTarget.value;
                  channelId.value = '';
                  saved.value = false;
                });
                if (guildId.value) void model.loadChannels(guildId.value);
              }}
            >
              <option value="">{guilds ? 'Pick a server' : 'Loading servers…'}</option>
              {guilds?.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          <label class="flex flex-col gap-1 text-sm">
            Channel
            <select
              class={INPUT}
              value={channelId.value}
              disabled={!guildId.value || !channels}
              onChange={(e) => {
                batch(() => {
                  channelId.value = e.currentTarget.value;
                  saved.value = false;
                });
              }}
            >
              <option value="">
                {!guildId.value
                  ? 'Pick a server first'
                  : channels
                    ? 'Pick a channel'
                    : 'Loading channels…'}
              </option>
              {channels?.map((c) => (
                <option key={c.id} value={c.id}>
                  #{c.name}
                </option>
              ))}
            </select>
          </label>
          <div class="flex items-center gap-2">
            <button
              type="submit"
              class={TOUCH_KEY}
              disabled={busy.value || !guildId.value || !channelId.value}
            >
              Save
            </button>
            {saved.value && <span class="text-sm text-text-muted">Saved</span>}
          </div>
        </form>
      )}
      {error.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {error}
        </p>
      )}
      {status.postError && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          The last post failed: {status.postError}
        </p>
      )}
    </Step>
  );
}

/** Send test with Confirm: proves that a click on the bot's button reaches iEngineer. */
function TestStep({ model, status }: { model: DiscordBot; status: DiscordBotStatus }) {
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);
  const test = status.test;
  const pending = !!test && !test.confirmedAt;
  // Re-read while the test waits for its click: once per test, stopped on confirmation or leaving the page.
  useEffect(() => (pending ? model.watchTest() : undefined), [model, pending, test?.sentAt]);

  return (
    <Step title="5. Test">
      <p class="m-0 text-sm">
        Posts a message with a <strong>Confirm</strong> button to the chosen channel. Pressing it
        checks that Discord reaches iEngineer.
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class={TOUCH_KEY}
          disabled={busy.value || !status.destination}
          onClick={async () => {
            batch(() => {
              busy.value = true;
              error.value = null;
            });
            const outcome = await model.sendTest();
            batch(() => {
              busy.value = false;
              if (!outcome.ok) error.value = outcome.message;
            });
          }}
        >
          {busy.value ? 'Sending…' : 'Send test'}
        </button>
        {!status.destination && (
          <span class="text-sm text-text-muted">Choose where notifications go first.</span>
        )}
      </div>
      {test && (
        <p role="status" class="m-0 text-sm">
          {test.confirmedAt
            ? `Confirmed by ${test.confirmedBy ?? 'someone'} at ${timeOf(test.confirmedAt)}: buttons reach iEngineer.`
            : `Sent at ${timeOf(test.sentAt)} · Waiting for a click`}
        </p>
      )}
      {error.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {error}
        </p>
      )}
    </Step>
  );
}

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** A value to copy into Discord, with its Copy button; the value stays readable for copying by hand. */
function CopyValue({ label, value }: { label: string; value: string }) {
  const state = useSignal<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div class="flex flex-wrap items-center gap-2">
      <code class="min-w-0 flex-1 text-xs break-all">{value}</code>
      <button
        type="button"
        class={TOUCH_KEY}
        aria-label={`Copy the ${label}`}
        onClick={async () => {
          clearTimeout(timer.current);
          state.value = (await copyText(value)) ? 'copied' : 'failed';
          timer.current = setTimeout(() => (state.value = 'idle'), 2_000);
        }}
      >
        {state.value === 'copied' ? 'Copied' : state.value === 'failed' ? 'Copy failed' : 'Copy'}
      </button>
    </div>
  );
}
