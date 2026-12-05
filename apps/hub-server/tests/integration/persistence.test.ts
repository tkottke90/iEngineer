/**
 * PostgreSQL integration: migrations apply to an empty database and the
 * writer stores sessions, laps, pit stops and samples queryable by session.
 *
 * Requires DATABASE_URL pointing at a DISPOSABLE database (tables are
 * dropped); skipped otherwise.
 *   DATABASE_URL=postgresql://… npm run test:integration -w apps/hub-server
 */
import { describe, it, before, after } from 'mocha';
import { expect } from 'chai';
import pg from 'pg';
import { runMigrations } from '../../src/db/client.js';
import { createPgWriter, applyRetention } from '../../src/persistence/pg-writer.js';
import { PersistenceQueue } from '../../src/persistence/queue.js';

const DATABASE_URL = process.env.DATABASE_URL;

describe('PostgreSQL persistence', function () {
  this.timeout(20_000);
  let pool: pg.Pool;

  before(async function () {
    if (!DATABASE_URL) return this.skip();
    pool = new pg.Pool({ connectionString: DATABASE_URL });
    await pool.query(
      'DROP TABLE IF EXISTS sessions, laps, pit_stops, telemetry_samples, engineer_events, overlay_files, overlays, _migrations CASCADE',
    );
  });

  after(async () => {
    await pool?.end();
  });

  it('applies all migrations to an empty database, then is idempotent', async () => {
    const applied = await runMigrations(pool);
    expect(applied).to.deep.equal([
      '003_drop_engineer_events.sql',
      '004_telemetry.sql',
      '005_overlays.sql',
    ]);
    expect(await runMigrations(pool)).to.deep.equal([]);
    const { rows } = await pool.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`,
    );
    expect(rows.map((r) => r.table_name)).to.include.members([
      'sessions',
      'laps',
      'pit_stops',
      'telemetry_samples',
    ]);
  });

  it('writes a session with laps, a pit stop and samples through the queue', async () => {
    const q = new PersistenceQueue(createPgWriter(pool));
    const key = 'it-9001:0';
    const t0 = Date.now() - 60_000;
    q.enqueue({
      kind: 'session_start',
      sessionKey: key,
      startedAt: t0,
      subSessionId: 9001,
      sessionId: 1,
      sessionNum: 0,
      trackName: 'Okayama',
      carName: 'MX-5',
      sessionType: 'Race',
    });
    for (let lap = 1; lap <= 3; lap++) {
      q.enqueue({
        kind: 'lap',
        record: {
          sessionKey: key,
          lap,
          lapTime: 90 + lap / 10,
          fuelStart: 30 - lap * 2,
          fuelEnd: 28 - lap * 2,
          fuelUsed: 2,
          validForFuel: lap > 1,
          validForPace: lap > 1,
          exclusions: lap === 1 ? ['partial'] : [],
          completedAt: t0 + lap * 90_000,
        },
      });
    }
    q.enqueue({
      kind: 'pit_stop',
      record: {
        sessionKey: key,
        lap: 3,
        enteredAt: t0 + 300_000,
        exitedAt: t0 + 330_000,
        durationS: 30,
        fuelBefore: 20,
        fuelAfter: 40,
        fuelAdded: 20,
        serviced: true,
        repairLeftAtEntry: 0,
        optRepairLeftAtEntry: 0,
      },
    });
    for (let i = 0; i < 5; i++) {
      q.enqueue({
        kind: 'sample',
        sample: {
          sessionKey: key,
          ts: t0 + i * 1000,
          sessionTime: i,
          lap: 1,
          lapDistPct: i / 10,
          speed: 50,
          gear: 4,
          rpm: 7000,
          throttle: 1,
          brake: 0,
          fuelLevel: 30,
          onPitRoad: false,
        },
      });
    }
    q.enqueue({ kind: 'session_end', sessionKey: key, endedAt: t0 + 400_000 });
    await q.flush();
    expect(q.stats()).to.include({ queued: 0, written: 11, healthy: true });

    const session = (await pool.query('SELECT * FROM sessions WHERE session_key = $1', [key]))
      .rows[0];
    expect(session.track_name).to.equal('Okayama');
    expect(session.ended_at).to.not.equal(null);
    const laps = (
      await pool.query(
        'SELECT lap, fuel_used, valid_for_fuel, exclusions FROM laps WHERE session_key = $1 ORDER BY lap',
        [key],
      )
    ).rows;
    expect(laps).to.have.length(3);
    expect(laps[0].exclusions).to.deep.equal(['partial']);
    expect(laps[1].valid_for_fuel).to.equal(true);
    const stops = (
      await pool.query('SELECT fuel_added, serviced FROM pit_stops WHERE session_key = $1', [key])
    ).rows;
    expect(stops).to.deep.equal([{ fuel_added: 20, serviced: true }]);
    const samples = (
      await pool.query('SELECT count(*)::int AS n FROM telemetry_samples WHERE session_key = $1', [
        key,
      ])
    ).rows[0];
    expect(samples.n).to.equal(5);

    // Re-delivery is harmless (upserts / ON CONFLICT DO NOTHING).
    q.enqueue({
      kind: 'lap',
      record: {
        sessionKey: key,
        lap: 2,
        lapTime: 91,
        fuelStart: 26,
        fuelEnd: 24,
        fuelUsed: 2,
        validForFuel: true,
        validForPace: true,
        exclusions: [],
        completedAt: t0,
      },
    });
    await q.flush();
    expect(q.stats().healthy).to.equal(true);
  });

  it('retention removes only samples older than the window', async () => {
    await pool.query(
      `INSERT INTO telemetry_samples (session_key, ts) VALUES ('old', now() - interval '40 days'), ('new', now())`,
    );
    const deleted = await applyRetention(pool, 30);
    expect(deleted).to.equal(1);
    const { rows } = await pool.query(
      `SELECT session_key FROM telemetry_samples WHERE session_key IN ('old','new')`,
    );
    expect(rows.map((r) => r.session_key)).to.deep.equal(['new']);
  });

  it('keeps data queued while the database is unreachable', async () => {
    const dead = new pg.Pool({
      connectionString: 'postgresql://x:y@127.0.0.1:1/none',
      connectionTimeoutMillis: 500,
    });
    dead.on('error', () => {});
    const q = new PersistenceQueue(createPgWriter(dead));
    q.enqueue({ kind: 'session_end', sessionKey: 'k', endedAt: 1 });
    await q.flush();
    expect(q.stats()).to.include({ queued: 1, healthy: false, dropped: 0 });
    await dead.end();
  });
});
