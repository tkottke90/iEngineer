import { useEffect, useState } from 'preact/hooks';
import { invoke } from '@tauri-apps/api/core';
import { Plate } from '../components/Plate.js';
import { Switch } from '../components/Switch.js';
import { useTauriValue } from '../useTauri.js';
import type { AppConfig } from '../generated/AppConfig.js';

/**
 * Whether the app lives in the tray and whether it starts with Windows. Both are off until the user turns them on.
 * The tray setting is the config's (the tray menu and other views change it too); the startup entry is the OS's,
 * read each time so it cannot disagree with the Startup Apps list.
 */
export function WindowSection({ config }: { config: AppConfig }) {
  const live = useTauriValue<AppConfig>('get_config', 'config://changed', true);
  const keepInTray = (live ?? config).keep_in_tray;
  const [autostart, setAutostart] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<boolean>('autostart_status')
      .then(setAutostart)
      .catch((e) => setError(String(e)));
  }, []);

  return (
    <Plate title="Window">
      <Switch
        id="keep-in-tray"
        label="Keep running in the tray when I close the window"
        checked={keepInTray}
        onChange={(enabled) =>
          invoke('set_keep_in_tray', { enabled }).catch((e) => setError(String(e)))
        }
      />
      <p class="mb-2 text-sm text-text-muted">
        Closing the window hides it; use Quit in the tray menu to exit. Off, closing the window
        quits.
      </p>
      <Switch
        id="start-with-windows"
        label="Start with Windows"
        checked={autostart}
        onChange={(enabled) =>
          invoke<boolean>('set_autostart', { enabled })
            .then((now) => {
              setAutostart(now);
              setError(null);
            })
            .catch((e) => setError(String(e)))
        }
      />
      <p class="text-sm text-text-muted">
        Adds iEngineer to your startup apps. With the tray on, it starts hidden there.
      </p>
      {error && (
        <p role="alert" class="mt-2 text-sm text-danger-500">
          {error}
        </p>
      )}
    </Plate>
  );
}
