import { useEffect, useState } from 'preact/hooks';
import { invoke } from '@tauri-apps/api/core';
import { SettingsTabs } from '@iracing-engineer/ui';
import { DebugPanel } from './DebugPanel.js';
import { AccountSection, validateServerUrl } from './AccountSection.js';
import { Plate } from '../components/Plate.js';
import { WindowSection } from './WindowSection.js';
import { ObsSection } from './ObsSection.js';
import type { AppConfig } from '../generated/AppConfig.js';

export type SetupTabId = 'connection' | 'debug';

interface SetupProps {
  initialTab?: SetupTabId;
}

export function Setup({ initialTab }: SetupProps = {}) {
  const [formState, setFormState] = useState<AppConfig | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // The server address last saved: sign-in uses it, not one still being typed.
  const [savedServerUrl, setSavedServerUrl] = useState('');

  useEffect(() => {
    invoke<AppConfig>('get_config')
      .then((config) => {
        setFormState(config);
        setSavedServerUrl(config.server_url);
      })
      .catch(console.error);
  }, []);

  if (!formState) {
    return <div class="setup text-text-muted">Loading settings…</div>;
  }

  // Shown in the Account section; it only blocks Save here.
  const serverUrlError = validateServerUrl(formState.server_url);

  const handleSave = () => {
    invoke('save_config', { config: formState })
      .then(() => {
        setSaveError(null);
        setSaved(true);
        // The server keeps the address as its origin, e.g. without a trailing slash.
        return invoke<AppConfig>('get_config').then((config) => {
          setFormState(config);
          setSavedServerUrl(config.server_url);
        });
      })
      .catch((e) => setSaveError(String(e)));
  };

  const connectionTab = (
    <div class="flex flex-col gap-4">
      <Plate>
        <AccountSection
          serverUrl={formState.server_url}
          savedServerUrl={savedServerUrl}
          onServerUrlChange={(server_url) => {
            setSaved(false);
            setFormState({ ...formState, server_url });
          }}
        />
        <div class="mt-3 flex items-center gap-3">
          <button onClick={handleSave} disabled={serverUrlError !== null}>
            Save
          </button>
          {saved && <span class="text-brand-500">Saved</span>}
          {saveError && (
            <span role="alert" class="text-danger-500">
              {saveError}
            </span>
          )}
        </div>
      </Plate>
      <ObsSection config={formState} />
      <WindowSection config={formState} />
    </div>
  );

  return (
    <div class="setup">
      <SettingsTabs
        initialTabId={initialTab}
        tabs={[
          { id: 'connection', label: 'Connection', content: connectionTab },
          { id: 'debug', label: 'Debug', content: <DebugPanel /> },
        ]}
      />
    </div>
  );
}
