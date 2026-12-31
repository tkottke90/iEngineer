import { useEffect, useState } from 'preact/hooks';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

import { Plate } from '../components/Plate.js';
import type { AccountStatus } from '../generated/AccountStatus.js';
import type { ReplayStatus } from '../generated/ReplayStatus.js';
import type { ReplaySummary } from '../generated/ReplaySummary.js';

const SPEEDS = [0.5, 1, 2, 5, 10, 20];

/** `m:ss`, or `h:mm:ss` from an hour up. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Tauri rejects an invoke with the command's error string. */
const message = (e: unknown): string =>
  typeof e === 'string' ? e : e instanceof Error ? e.message : String(e);

const STATE_LABEL: Record<string, string> = {
  playing: 'Playing',
  paused: 'Paused',
  finished: 'Finished',
  stopped: 'Stopped',
};

function Summary({ summary }: { summary: ReplaySummary }) {
  return (
    <>
      <table class="live-values" data-testid="replay-summary">
        <tbody>
          <tr>
            <th>File</th>
            <td>{summary.fileName}</td>
          </tr>
          <tr>
            <th>Track</th>
            <td>{summary.trackName}</td>
          </tr>
          <tr>
            <th>Car</th>
            <td>{summary.carName}</td>
          </tr>
          <tr>
            <th>Session</th>
            <td>{summary.sessionType}</td>
          </tr>
          <tr>
            <th>Length</th>
            <td>{formatClock(summary.durationS)}</td>
          </tr>
        </tbody>
      </table>
      {summary.missingUseful.length > 0 && (
        <p
          data-testid="replay-missing"
          style={{ color: 'var(--color-warning-500)', fontSize: '0.85rem' }}
        >
          This file does not record {summary.missingUseful.join(', ')}. Those fields will be missing
          from the replay.
        </p>
      )}
    </>
  );
}

/**
 * Import an iRacing `.ibt` and publish it to Redis as if it were a live
 * session. Only the player's car is in the file, so the field is empty.
 */
export function Replay() {
  const [status, setStatus] = useState<ReplayStatus | null>(null);
  // A replay publishes through the connection sign-in issued (Docs/Specs/client-redis-credentials.md §2).
  const [account, setAccount] = useState<AccountStatus | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [summary, setSummary] = useState<ReplaySummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    invoke<ReplayStatus>('get_replay_status')
      .then(setStatus)
      .catch((e) => setError(message(e)));
    let cancelled = false;
    invoke<AccountStatus>('account_status')
      .then((a) => !cancelled && setAccount(a))
      .catch(console.error);
    const unlisteners: UnlistenFn[] = [];
    const keep = (u: UnlistenFn) => {
      if (cancelled) u();
      else unlisteners.push(u);
    };
    listen<ReplayStatus>('replay://status', (e) => {
      if (!cancelled) setStatus(e.payload);
    })
      .then(keep)
      .catch(console.error);
    listen<AccountStatus>('account://changed', (e) => {
      if (!cancelled) setAccount(e.payload);
    })
      .then(keep)
      .catch(console.error);
    return () => {
      cancelled = true;
      unlisteners.forEach((u) => u());
    };
  }, []);

  const run = async (command: string, args?: Record<string, unknown>) => {
    setError(null);
    try {
      await invoke(command, args);
    } catch (e) {
      setError(message(e));
    }
  };

  const choose = async () => {
    setError(null);
    setConfirming(false);
    try {
      const picked = await invoke<string | null>('replay_pick_file');
      if (!picked) return;
      setPath(picked);
      setSummary(null);
      setSummary(await invoke<ReplaySummary>('replay_inspect', { path: picked }));
    } catch (e) {
      setPath(null);
      setError(message(e));
    }
  };

  const start = async () => {
    setConfirming(false);
    await run('replay_start', { path });
  };

  const target = account?.state === 'signedIn' ? account.redisTarget : null;
  const active = status != null && status.state !== 'idle';
  const progress = status && status.durationS > 0 ? (status.positionS / status.durationS) * 100 : 0;

  return (
    <Plate title="Replay">
      <p style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
        Publish an iRacing telemetry file (.ibt) to Redis as if it were a live session. The file
        holds only your car, and only while you were driving.
      </p>

      {error && (
        <p role="alert" data-testid="replay-error" style={{ color: 'var(--color-danger-500)' }}>
          {error}
        </p>
      )}

      {active && status?.summary ? (
        <>
          <Summary summary={status.summary} />
          <p data-testid="replay-state">
            <strong>{STATE_LABEL[status.state] ?? status.state}</strong> ·{' '}
            {formatClock(status.positionS)} / {formatClock(status.durationS)}
          </p>
          <progress value={progress} max={100} style={{ width: '100%' }} />
          {target && (
            <p style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>
              Publishing to {target}
            </p>
          )}
          {status.error && (
            <p
              role="alert"
              data-testid="replay-stop-reason"
              style={{ color: 'var(--color-warning-500)' }}
            >
              {status.error}
            </p>
          )}
          <p>
            {status.state === 'playing' && (
              <button onClick={() => run('replay_pause')}>Pause</button>
            )}
            {status.state === 'paused' && (
              <button onClick={() => run('replay_play')}>Resume</button>
            )}{' '}
            {(status.state === 'playing' || status.state === 'paused') && (
              <button onClick={() => run('replay_stop')}>Stop</button>
            )}{' '}
            <label>
              Speed{' '}
              <select
                data-testid="replay-speed"
                value={String(status.speed)}
                onChange={(e) =>
                  run('replay_set_speed', { speed: Number((e.target as HTMLSelectElement).value) })
                }
              >
                {SPEEDS.map((s) => (
                  <option key={s} value={String(s)}>
                    {s}×
                  </option>
                ))}
              </select>
            </label>
          </p>
        </>
      ) : !target ? (
        <p data-testid="replay-sign-in" style={{ color: 'var(--color-text-muted)' }}>
          {account?.state === 'signedIn'
            ? 'The server has no Redis address for clients, so a replay has nowhere to go.'
            : 'Sign in under Settings → Connection to publish a replay.'}
        </p>
      ) : (
        <>
          {status?.error && (
            <p
              role="alert"
              data-testid="replay-stop-reason"
              style={{ color: 'var(--color-warning-500)' }}
            >
              The last replay stopped: {status.error}
            </p>
          )}
          <p>
            <button onClick={choose}>Choose file…</button>
          </p>
          {summary && (
            <>
              <Summary summary={summary} />
              {confirming ? (
                <p data-testid="replay-confirm">
                  This will publish to <strong>{target}</strong>. If that is a real hub, the replay
                  is recorded there as a session. <button onClick={start}>Publish</button>{' '}
                  <button onClick={() => setConfirming(false)}>Cancel</button>
                </p>
              ) : (
                <p>
                  <button onClick={() => setConfirming(true)}>Start replay</button>
                </p>
              )}
            </>
          )}
        </>
      )}
    </Plate>
  );
}
