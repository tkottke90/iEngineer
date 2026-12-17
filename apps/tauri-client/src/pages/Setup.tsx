import { useEffect, useState } from 'preact/hooks';
import { invoke } from '@tauri-apps/api/core';
import { SettingsTabs } from '@iracing-engineer/ui';
import { DebugPanel } from './DebugPanel.js';
import { AccountSection, validateServerUrl } from './AccountSection.js';
import type { AppConfig } from '../generated/AppConfig.js';

interface TestResult {
  ok: boolean;
  latencyMs: number | null;
  error: string | null;
}

type TestState = TestResult | 'running' | null;

type ConnStatus = 'checking' | 'connected' | 'disconnected';

const STATUS_COLOR: Record<ConnStatus, string> = {
  connected: '#22c55e',
  disconnected: '#ef4444',
  checking: '#9ca3af',
};

function StatusBadge({ status }: { status: ConnStatus }) {
  const label =
    status === 'connected' ? 'Connected' : status === 'checking' ? 'Checking…' : 'Disconnected';
  return (
    <span
      class={`conn-status ${status}`}
      style={{ color: STATUS_COLOR[status], fontWeight: 600, whiteSpace: 'nowrap' }}
    >
      ● {label}
    </span>
  );
}

export type SetupTabId = 'connection' | 'debug';

interface SetupProps {
  initialTab?: SetupTabId;
}

/** Returns a user-facing validation message, or null when the URL is usable. */
export function validateRedisUrl(url: string): string | null {
  if (!url.trim()) return 'Redis URL is required';
  if (!/^rediss?:\/\/.+/.test(url.trim())) return 'Redis URL must start with redis:// or rediss://';
  return null;
}

export function Setup({ initialTab }: SetupProps = {}) {
  const [formState, setFormState] = useState<AppConfig | null>(null);
  const [redisStatus, setRedisStatus] = useState<ConnStatus>('checking');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [testResult, setTestResult] = useState<TestState>(null);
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

  // Live status: check on mount and every 5 s against the current URL value.
  const redisUrl = formState?.redis_url ?? '';
  useEffect(() => {
    if (!formState) return;
    let cancelled = false;
    const check = () => {
      invoke<boolean>('check_redis', { url: redisUrl })
        .then((ok) => !cancelled && setRedisStatus(ok ? 'connected' : 'disconnected'))
        .catch(() => !cancelled && setRedisStatus('disconnected'));
    };
    check();
    const id = setInterval(check, 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [redisUrl, formState !== null]);

  if (!formState) {
    return <div class="setup">Loading settings…</div>;
  }

  const validationError = validateRedisUrl(formState.redis_url);
  // Shown in the Account section; it only blocks Save here.
  const serverUrlError = validateServerUrl(formState.server_url);

  const runTest = () => {
    setTestResult('running');
    const started = Date.now();
    invoke<boolean>('check_redis', { url: formState.redis_url })
      .then((ok) =>
        setTestResult({
          ok,
          latencyMs: Date.now() - started,
          error: ok ? null : 'not reachable',
        }),
      )
      .catch((e) => setTestResult({ ok: false, latencyMs: null, error: String(e) }));
  };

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
      <h2>Connection</h2>
      <p style={{ color: '#9ca3af', fontSize: '0.85rem' }}>
        Telemetry is published to this Redis server; camera commands from the hub arrive on the same
        server.
      </p>
      {validationError && (
        <p role="alert" style={{ color: '#ef4444', fontSize: '0.85rem' }}>
          {validationError}
        </p>
      )}
      <div
        class="conn-field"
        style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}
      >
        <label htmlFor="redis-url" style={{ width: '9rem' }}>
          Redis URL
        </label>
        <input
          id="redis-url"
          type="text"
          style={{ flex: 1 }}
          value={formState.redis_url}
          onInput={(e) => {
            setSaved(false);
            setFormState({ ...formState, redis_url: (e.target as HTMLInputElement).value });
          }}
        />
        <StatusBadge status={redisStatus} />
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
          <button onClick={runTest} disabled={testResult === 'running'}>
            Test Redis
          </button>
          {testResult === 'running' && <span style={{ color: '#9ca3af' }}>testing…</span>}
          {testResult && testResult !== 'running' && (
            <span
              data-testid="test-result-redis"
              style={{
                color: testResult.ok ? '#bbf7d0' : '#fecaca',
                background: testResult.ok ? '#14532d' : '#7f1d1d',
                padding: '0.1rem 0.5rem',
                borderRadius: '9999px',
                fontSize: '0.8rem',
                whiteSpace: 'nowrap',
              }}
            >
              {testResult.ok
                ? `✓ Connected${testResult.latencyMs != null ? ` (${testResult.latencyMs}ms)` : ''}`
                : `✗ ${testResult.error ?? 'failed'}`}
            </span>
          )}
        </span>
      </div>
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
        <button onClick={handleSave} disabled={validationError !== null || serverUrlError !== null}>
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
