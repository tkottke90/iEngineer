import { useEffect, useState } from 'preact/hooks';
import { invoke } from '@tauri-apps/api/core';
import { SettingsTabs } from '@iracing-engineer/ui';
import { DebugPanel } from './DebugPanel.js';
import { AccountSection, validateServerUrl } from './AccountSection.js';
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
    return <div class="setup">Loading settings…</div>;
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
    <section>
      <AccountSection
        serverUrl={formState.server_url}
        savedServerUrl={savedServerUrl}
        onServerUrlChange={(server_url) => {
          setSaved(false);
          setFormState({ ...formState, server_url });
        }}
      />
      <h2 style={{ marginTop: '1.5rem' }}>Camera control</h2>
      <p style={{ color: '#9ca3af', fontSize: '0.85rem' }}>
        Lets the hub switch the in-game camera on this PC. Off by default: anything that can write
        to the Redis server could otherwise move your view.
      </p>
      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <input
          id="camera-control-enabled"
          type="checkbox"
          checked={formState.camera_control_enabled}
          onChange={(e) => {
            setSaved(false);
            setFormState({
              ...formState,
              camera_control_enabled: (e.target as HTMLInputElement).checked,
            });
          }}
        />
        Allow the hub to control the camera
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.4rem' }}>
        <input
          id="camera-refuse-while-driving"
          type="checkbox"
          checked={formState.camera_refuse_while_driving}
          disabled={!formState.camera_control_enabled}
          onChange={(e) => {
            setSaved(false);
            setFormState({
              ...formState,
              camera_refuse_while_driving: (e.target as HTMLInputElement).checked,
            });
          }}
        />
        Refuse while I am in the car
      </label>
      <div style={{ marginTop: '1rem' }}>
        <button onClick={handleSave} disabled={serverUrlError !== null}>
          Save
        </button>
        {saved && <span style={{ color: '#22c55e', marginLeft: '0.5rem' }}>Saved</span>}
        {saveError && (
          <span role="alert" style={{ color: '#ef4444', marginLeft: '0.5rem' }}>
            {saveError}
          </span>
        )}
      </div>
    </section>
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
