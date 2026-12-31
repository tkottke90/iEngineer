import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

import { Plate } from '../components/Plate.js';
import { StatusTag, type TagState } from '../components/StatusTag.js';
import { Switch } from '../components/Switch.js';
import { useTauriValue } from '../useTauri.js';
import type { AccountStatus } from '../generated/AccountStatus.js';
import type { AppConfig } from '../generated/AppConfig.js';
import type { ClientInfo } from '../generated/ClientInfo.js';
import type { ConnectionStatus } from '../generated/ConnectionStatus.js';
import type { DebugSnapshot } from '../generated/DebugSnapshot.js';
import type { PublisherStatus } from '../generated/PublisherStatus.js';
import type { ReplayStatus } from '../generated/ReplayStatus.js';
import type { SessionInfo } from '../generated/SessionInfo.js';

const fmt = (v: number | null | undefined, digits = 1, unit = '') =>
  v == null ? '—' : `${v.toFixed(digits)}${unit}`;

function Row({
  label,
  children,
  testId,
}: {
  label: string;
  children: ComponentChildren;
  testId?: string;
}) {
  return (
    <div
      class="flex items-center justify-between gap-4 border-b border-border-lo py-1.5 last:border-0"
      data-testid={testId}
    >
      <span class="text-text-muted">{label}</span>
      <span>{children}</span>
    </div>
  );
}

function Readout({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div class="ht-readout font-mono text-3xl!">{value}</div>
      <div class="ht-tag mt-1">{label}</div>
    </div>
  );
}

function accountLabel(account: AccountStatus | null): { state: TagState; text: string } {
  if (!account) return { state: 'off', text: 'Checking…' };
  switch (account.state) {
    case 'signedIn':
      return { state: 'on', text: `Signed in as ${account.displayName}` };
    case 'signingIn':
      return { state: 'off', text: 'Signing in…' };
    case 'noServer':
      return { state: 'off', text: 'No server set' };
    case 'versionMismatch':
      return { state: 'alert', text: 'Version mismatch' };
    case 'unreachable':
      return { state: 'alert', text: 'Server unreachable' };
    default:
      return { state: 'off', text: 'Not signed in' };
  }
}

/** The publisher idles whenever it has nowhere to send, which is not only when nobody is signed in. */
export function publisherLabel(
  p: PublisherStatus | null,
  account: AccountStatus | null = null,
): string {
  if (p == null) return 'Checking…';
  if (p.state === 'idle') {
    const signedOut = !account || ['noServer', 'signedOut', 'signingIn'].includes(account.state);
    return signedOut ? 'Not signed in' : 'Not sending';
  }
  if (p.state === 'connected') return 'Publishing';
  if (p.state === 'backoff') return `Retrying (attempt ${p.attempt})`;
  return 'Connecting…';
}

/**
 * Compact local view: connection state for iRacing and Redis, the current
 * session, and a handful of live values. Updates arrive via Tauri events; the
 * full field browser lives in Settings → Debug.
 */
export function Live() {
  const [status, setStatus] = useState<ConnectionStatus>('Disconnected');
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [snapshot, setSnapshot] = useState<DebugSnapshot | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [publisher, setPublisher] = useState<PublisherStatus | null>(null);
  const [client, setClient] = useState<ClientInfo | null>(null);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [refuseWhileDriving, setRefuseWhileDriving] = useState(true);
  const [replay, setReplay] = useState<ReplayStatus | null>(null);

  useEffect(() => {
    invoke<ConnectionStatus>('get_iracing_status').then(setStatus).catch(console.error);
    invoke<SessionInfo | null>('get_session_data').then(setSession).catch(console.error);
    invoke<PublisherStatus>('get_publisher_status').then(setPublisher).catch(console.error);
    invoke<ClientInfo>('get_client_info').then(setClient).catch(console.error);
    invoke<ReplayStatus | null>('get_replay_status').then(setReplay).catch(console.error);
    const readConfig = () =>
      invoke<AppConfig | null>('get_config')
        .then((c) => {
          setCameraEnabled(c?.camera_control_enabled ?? false);
          setRefuseWhileDriving(c?.camera_refuse_while_driving ?? true);
        })
        .catch(console.error);
    readConfig();
    const refreshSnapshot = () =>
      invoke<DebugSnapshot>('get_debug_snapshot')
        .then((s) => {
          setSnapshot(s);
          setUpdatedAt(Date.now());
        })
        .catch(console.error);
    refreshSnapshot();
    // The snapshot event only fires during a session; poll so Redis status
    // stays fresh while idle.
    const poll = setInterval(refreshSnapshot, 2000);
    const tick = setInterval(() => setNow(Date.now()), 1000);

    const unlisteners: UnlistenFn[] = [];
    let cancelled = false;
    (async () => {
      unlisteners.push(
        await listen<ConnectionStatus>('iracing://status-changed', (e) => {
          if (!cancelled) setStatus(e.payload);
        }),
        await listen<SessionInfo | null>('iracing://session-changed', (e) => {
          if (!cancelled) setSession(e.payload);
        }),
        await listen<PublisherStatus>('redis://publisher-status', (e) => {
          if (!cancelled) setPublisher(e.payload);
        }),
        // The tray and Settings change the same switches.
        await listen('config://changed', () => {
          if (!cancelled) readConfig();
        }),
        await listen<ReplayStatus>('replay://status', (e) => {
          if (!cancelled) setReplay(e.payload);
        }),
        await listen<DebugSnapshot>('telemetry:debug-snapshot', (e) => {
          if (cancelled) return;
          setSnapshot(e.payload);
          setUpdatedAt(Date.now());
        }),
      );
    })().catch(console.error);

    return () => {
      cancelled = true;
      clearInterval(poll);
      clearInterval(tick);
      unlisteners.forEach((u) => u());
    };
  }, []);

  const ageS = updatedAt == null ? null : Math.max(0, (now - updatedAt) / 1000);
  const accountStatus = useTauriValue<AccountStatus>('account_status', 'account://changed');
  const account = accountLabel(accountStatus);
  const publishing = publisher?.state === 'connected';
  const setCamera = (enabled: boolean) => {
    setCameraEnabled(enabled);
    invoke('set_camera_control_enabled', { enabled }).catch(console.error);
  };
  const setRefuse = (enabled: boolean) => {
    setRefuseWhileDriving(enabled);
    invoke('set_camera_refuse_while_driving', { enabled }).catch(console.error);
  };

  return (
    <div class="flex flex-col gap-4">
      {replay && replay.state !== 'idle' && (
        <Plate tone="warn" role="status" data-testid="replay-banner">
          Replaying {replay.summary?.fileName ?? 'a file'} — this is recorded data, not a live
          session.
        </Plate>
      )}
      <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Plate title="Connection" tone={publishing ? 'ok' : 'default'} class="lg:col-span-2">
          <Row label="Account">
            <StatusTag state={account.state}>{account.text}</StatusTag>
          </Row>
          <Row label="Telemetry">
            <StatusTag state={publishing ? 'on' : publisher?.state === 'backoff' ? 'alert' : 'off'}>
              {publisherLabel(publisher, accountStatus)}
            </StatusTag>
          </Row>
          <Row label="iRacing">
            <StatusTag state={status === 'Connected' ? 'on' : 'off'}>{status}</StatusTag>
          </Row>
          <Row label="Redis">
            <StatusTag state={snapshot == null ? 'off' : snapshot.redisConnected ? 'on' : 'alert'}>
              {snapshot == null
                ? 'Checking…'
                : snapshot.redisConnected
                  ? 'Connected'
                  : 'Disconnected'}
            </StatusTag>
          </Row>
          {publisher?.redisTarget && (
            <p data-testid="publisher-target" class="mt-2 font-mono text-xs text-text-muted">
              Publishing to {publisher.redisTarget}
            </p>
          )}
          {publisher?.lastError && publisher.state !== 'connected' && (
            <p role="alert" class="mt-2 text-sm text-warning-500">
              Last Redis error: {publisher.lastError}
            </p>
          )}
        </Plate>

        <Plate title="Remote commands">
          <p data-testid="camera-support" class="mb-2 text-sm text-text-muted">
            {client == null
              ? '…'
              : !client.cameraSupported
                ? `Camera control is unavailable on ${client.platform}: Windows only.`
                : cameraEnabled
                  ? 'The hub can switch your camera.'
                  : 'Off: turn it on to let the hub switch your camera. Anything that can write to the Redis server could otherwise move your view.'}
          </p>
          <Switch
            id="camera-control-enabled"
            label="Allow the hub to control the camera"
            checked={cameraEnabled}
            onChange={setCamera}
          />
          <Switch
            id="camera-refuse-while-driving"
            label="Refuse while I am in the car"
            checked={refuseWhileDriving}
            disabled={!cameraEnabled}
            onChange={setRefuse}
          />
        </Plate>

        <Plate title="Session">
          {session ? (
            <p data-testid="live-session" class="mb-3">
              <strong>{session.track_display_name ?? session.track_name}</strong> ·{' '}
              {session.session_type} · {session.car_name}
            </p>
          ) : (
            <p class="mb-3 text-text-muted">No active session</p>
          )}
          <div class="flex flex-wrap gap-x-8 gap-y-3">
            <Readout label="Lap" value={fmt(snapshot?.currentLap, 0)} />
            <Readout label="Fuel L" value={fmt(snapshot?.fuelRemaining, 2)} />
            <Readout
              label="Track"
              value={
                snapshot?.trackPosition == null
                  ? '—'
                  : `${(snapshot.trackPosition * 100).toFixed(0)}%`
              }
            />
          </div>
          <div class="mt-3 flex gap-6 text-sm text-text-muted">
            <span>Δ best lap {fmt(snapshot?.lapTimeDelta, 3, ' s')}</span>
            <span>
              Hub lag {snapshot?.redisStreamLagMs == null ? '—' : `${snapshot.redisStreamLagMs} ms`}
            </span>
          </div>
          <p class="mt-2 text-xs text-text-muted">
            Updated {ageS == null ? 'never' : `${ageS.toFixed(0)} s ago`}
          </p>
        </Plate>
      </div>
    </div>
  );
}
