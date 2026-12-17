import { useEffect, useState } from 'preact/hooks';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

import type { AppConfig } from '../generated/AppConfig.js';
import type { ClientInfo } from '../generated/ClientInfo.js';
import type { ConnectionStatus } from '../generated/ConnectionStatus.js';
import type { DebugSnapshot } from '../generated/DebugSnapshot.js';
import type { PublisherStatus } from '../generated/PublisherStatus.js';
import type { ReplayStatus } from '../generated/ReplayStatus.js';
import type { SessionInfo } from '../generated/SessionInfo.js';

const fmt = (v: number | null | undefined, digits = 1, unit = '') =>
  v == null ? '—' : `${v.toFixed(digits)}${unit}`;

function Pill({ ok, label }: { ok: boolean | null; label: string }) {
  const color = ok == null ? '#9ca3af' : ok ? '#22c55e' : '#ef4444';
  return (
    <span style={{ color, fontWeight: 600, marginRight: '1rem', whiteSpace: 'nowrap' }}>
      ● {label}
    </span>
  );
}

export function publisherLabel(p: PublisherStatus | null): string {
  if (p == null) return 'Checking…';
  if (p.state === 'idle') return 'Not signed in';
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
  const [replay, setReplay] = useState<ReplayStatus | null>(null);

  useEffect(() => {
    invoke<ConnectionStatus>('get_iracing_status').then(setStatus).catch(console.error);
    invoke<SessionInfo | null>('get_session_data').then(setSession).catch(console.error);
    invoke<PublisherStatus>('get_publisher_status').then(setPublisher).catch(console.error);
    invoke<ClientInfo>('get_client_info').then(setClient).catch(console.error);
    invoke<ReplayStatus | null>('get_replay_status').then(setReplay).catch(console.error);
    invoke<AppConfig | null>('get_config')
      .then((c) => setCameraEnabled(c?.camera_control_enabled ?? false))
      .catch(console.error);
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

  return (
    <section class="live">
      <h2>Live</h2>
      {replay && replay.state !== 'idle' && (
        <p
          data-testid="replay-banner"
          style={{
            background: '#78350f',
            color: '#fde68a',
            padding: '0.4rem 0.6rem',
            borderRadius: 4,
          }}
        >
          Replaying {replay.summary?.fileName ?? 'a file'} — this is recorded data, not a live
          session.
        </p>
      )}
      <p>
        <Pill ok={status === 'Connected'} label={`iRacing: ${status}`} />
        <Pill
          ok={snapshot ? snapshot.redisConnected : null}
          label={`Redis: ${snapshot == null ? 'Checking…' : snapshot.redisConnected ? 'Connected' : 'Disconnected'}`}
        />
        <Pill
          ok={publisher == null ? null : publisher.state === 'connected'}
          label={`Publisher: ${publisherLabel(publisher)}`}
        />
      </p>
      {publisher?.redisTarget && (
        <p data-testid="publisher-target" style={{ fontSize: '0.85rem', color: '#9ca3af' }}>
          Publishing to {publisher.redisTarget}
        </p>
      )}
      {publisher?.lastError && publisher.state !== 'connected' && (
        <p role="alert" style={{ color: '#f59e0b', fontSize: '0.85rem' }}>
          Last Redis error: {publisher.lastError}
        </p>
      )}
      <p data-testid="camera-support" style={{ fontSize: '0.85rem', color: '#9ca3af' }}>
        Camera control:{' '}
        {client == null
          ? '…'
          : !client.cameraSupported
            ? `unavailable on ${client.platform} — Windows only`
            : cameraEnabled
              ? 'on (listening on camera:command)'
              : 'off — turn it on in Settings to let the hub switch your camera'}
      </p>
      {session ? (
        <p data-testid="live-session">
          <strong>{session.track_name}</strong> · {session.session_type} · {session.car_name}
        </p>
      ) : (
        <p style={{ color: '#9ca3af' }}>No active session</p>
      )}
      <table class="live-values">
        <tbody>
          <tr>
            <th>Fuel</th>
            <td>{fmt(snapshot?.fuelRemaining, 2, ' L')}</td>
          </tr>
          <tr>
            <th>Lap</th>
            <td>{fmt(snapshot?.currentLap, 0)}</td>
          </tr>
          <tr>
            <th>Track position</th>
            <td>
              {snapshot?.trackPosition == null
                ? '—'
                : `${(snapshot.trackPosition * 100).toFixed(1)}%`}
            </td>
          </tr>
          <tr>
            <th>Δ best lap</th>
            <td>{fmt(snapshot?.lapTimeDelta, 3, ' s')}</td>
          </tr>
          <tr>
            <th>Hub lag</th>
            <td>{snapshot?.redisStreamLagMs == null ? '—' : `${snapshot.redisStreamLagMs} ms`}</td>
          </tr>
        </tbody>
      </table>
      <p style={{ color: '#9ca3af', fontSize: '0.8rem' }}>
        Updated {ageS == null ? 'never' : `${ageS.toFixed(0)} s ago`}
      </p>
    </section>
  );
}
