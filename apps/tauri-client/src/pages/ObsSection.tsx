import { useEffect, useState } from 'preact/hooks';
import { invoke } from '@tauri-apps/api/core';
import { Plate } from '../components/Plate.js';
import { Switch } from '../components/Switch.js';
import { useTauriValue } from '../useTauri.js';
import type { AppConfig } from '../generated/AppConfig.js';
import type { ObsClientStatus } from '../generated/ObsClientStatus.js';

const STATUS_TEXT: Record<string, string> = {
  disabled: 'Off',
  connecting: 'Connecting to OBS…',
  unreachable: "Can't reach OBS. Check that it is running and its WebSocket server is on.",
  auth_failed: 'OBS refused the password. Save the right one, or turn OBS control off and on.',
  incompatible: 'This OBS is too old: obs-websocket 5 is needed.',
  connected: 'Connected',
};

/**
 * The connection to the user's OBS (Docs/Specs/obs-connection.md §1). Off until the user turns it on; the password is
 * written to the OS keychain and never read back here.
 */
export function ObsSection({ config }: { config: AppConfig }) {
  const live = useTauriValue<AppConfig>('get_config', 'config://changed', true) ?? config;
  const [status, setStatus] = useState<ObsClientStatus | null>(null);
  const pushed = useTauriValue<ObsClientStatus>('obs_status', 'obs://changed');
  const [url, setUrl] = useState(config.obs_url);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setStatus(pushed), [pushed]);

  /** Runs a command, shows why it failed, and reads the status again: a saved password changes no OBS state. */
  const run = (command: string, args: Record<string, unknown>) =>
    invoke(command, args)
      .then(() => {
        setError(null);
        return invoke<ObsClientStatus>('obs_status').then(setStatus);
      })
      .catch((e) => setError(String(e)));

  const save = async () => {
    await run('set_obs_url', { url });
    if (password) await run('set_obs_password', { password }).then(() => setPassword(''));
  };

  return (
    <Plate title="OBS">
      <Switch
        id="obs-enabled"
        label="Let me control OBS from the web app"
        checked={live.obs_enabled}
        onChange={(enabled) => void run('set_obs_enabled', { enabled })}
      />
      <label class="mt-2 block text-sm" for="obs-url">
        OBS WebSocket address
      </label>
      <input
        id="obs-url"
        type="text"
        class="w-full"
        value={url}
        onInput={(e) => setUrl((e.target as HTMLInputElement).value)}
      />
      <label class="mt-2 block text-sm" for="obs-password">
        Password
      </label>
      <input
        id="obs-password"
        type="password"
        class="w-full"
        autocomplete="off"
        placeholder={
          status?.hasPassword ? 'Saved. Type to replace it' : 'From OBS WebSocket settings'
        }
        value={password}
        onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
      />
      <div class="mt-3 flex items-center gap-3">
        <button onClick={() => void save()}>Save OBS settings</button>
        {status?.hasPassword && (
          <button onClick={() => void run('set_obs_password', { password: '' })}>
            Forget password
          </button>
        )}
      </div>
      <p class="mt-2 text-sm" data-testid="obs-status">
        {status?.serverOutdated
          ? 'The server needs an update before OBS can be controlled.'
          : (STATUS_TEXT[status?.status ?? ''] ?? '…')}
        {status?.status === 'connected' && status.currentScene && ` · ${status.currentScene}`}
      </p>
      {error && (
        <p role="alert" class="mt-2 text-sm text-danger-500">
          {error}
        </p>
      )}
    </Plate>
  );
}
