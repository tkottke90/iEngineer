import type { DiscordLinkStatus } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { KEY } from '@/components/camera/camera-controls';
import { DISCORD_LINK_START, getDiscordLink, unlinkDiscord } from '@/services/discord.service';
import { PreferencesPanel } from './preferences-layout';

const RESULTS: Record<string, string> = {
  taken: 'Another user has already connected that Discord account.',
  failed: 'Discord could not be connected. Try again.',
};

const API = { get: getDiscordLink, unlink: unlinkDiscord };

/**
 * The caller's own Discord account, which schedule alerts ping (Docs/Specs/discord-schedule-alerts.md §1). Shows
 * nothing while the server has Discord off or cannot be reached.
 */
export function DiscordAccount({
  api = API,
  result = new URLSearchParams(window.location.search).get('link'),
}: {
  api?: typeof API;
  result?: string | null;
}) {
  const link = useSignal<DiscordLinkStatus | null>(null);
  const error = useSignal<string | null>(null);
  const load = async () => {
    try {
      link.value = await api.get();
    } catch {
      link.value = null;
    }
  };
  // `load` reads only `api` and this component's own signals.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(), [api]);
  const status = link.value;
  if (!status) return null;
  const disconnect = async () => {
    try {
      await api.unlink();
      error.value = null;
      await load();
    } catch {
      error.value = "Couldn't reach the server";
    }
  };
  const problem = error.value ?? (result ? RESULTS[result] : undefined);

  return (
    <PreferencesPanel title="Your Discord account">
      <p class="m-0 text-sm text-text-muted">
        Schedule alerts mention you, and you can acknowledge them.
      </p>
      {status.account ? (
        <div class="flex flex-wrap items-center gap-3 text-sm">
          <span>
            Connected as <strong>{status.account.name}</strong>
          </span>
          <button type="button" class={KEY} onClick={() => void disconnect()}>
            Disconnect
          </button>
        </div>
      ) : status.available ? (
        // A full page load: the server answers with a redirect to Discord.
        <a class={`${KEY} self-start`} href={DISCORD_LINK_START} target="_self">
          Connect Discord
        </a>
      ) : (
        <p class="m-0 text-sm text-text-muted">
          This server cannot connect accounts yet. Its administrator sets that up with{' '}
          <code>discord.oauth</code> in the server's config.
        </p>
      )}
      {problem && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {problem}
        </p>
      )}
    </PreferencesPanel>
  );
}
