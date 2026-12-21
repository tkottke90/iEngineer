#!/usr/bin/env node
/**
 * Sets up the e2e server's world before it starts (apps/frontend/e2e/AGENTS.md). Playwright runs it ahead of the API
 * server on every run; `npm run e2e:prepare` in apps/frontend runs it by hand.
 *
 *   1. renders apps/frontend/e2e/Environment/config.template.yaml into the e2e config dir (scripts/render-config.mjs);
 *   2. drops and re-creates the e2e database, then migrates it with the server's gate;
 *   3. loads apps/frontend/e2e/Fixtures/database.sql, as the test account E2E_USER_SUB;
 *   4. replaces the e2e Redis prefix's keys with the Live race's checkpoint, so the server restores its session.
 *
 * Reads apps/frontend/e2e/.env when present; the environment wins. Uses the server's own dependencies (pg, ioredis, and
 * yaml, the parser its config manager reads the config with).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { Redis } from 'ioredis';
import pg from 'pg';
import YAML from 'yaml';
import { renderConfigFile } from './render-config.mjs';

const root = path.resolve(import.meta.dirname, '..');
const frontend = path.join(root, 'apps', 'frontend');
const server = path.join(root, 'apps', 'server');
const log = (message) => console.log(`[e2e-prepare] ${message}`);

async function main() {
  const envFile = path.join(frontend, 'e2e', '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  const mainSub = process.env.E2E_USER_SUB;
  if (!mainSub)
    throw new Error(
      "Set E2E_USER_SUB, the test account's OIDC subject (apps/frontend/e2e/.env.example)",
    );

  const configDir = process.env.CONFIG_DIR ?? path.join(frontend, '.e2e-config');
  const configPath = path.join(configDir, 'config.yaml');
  renderConfigFile(path.join(frontend, 'e2e', 'Environment', 'config.template.yaml'), configPath);
  log(`config: ${path.relative(root, configPath)}`);
  const config = YAML.parse(readFileSync(configPath, 'utf8'));

  const { database } = config;
  // Dropped below: never let a mistyped config point this at another database.
  if (!/_e2e$/.test(database.name)) {
    throw new Error(`Refusing to reset "${database.name}": the e2e database's name ends in _e2e`);
  }
  await resetDatabase(database);
  migrate(configDir);
  const openStints = await loadFixture(database, mainSub);
  await seedRedis(redisUrlOf(config), config.redis.keyPrefix, openStints);
  log('ready');
}

/** As the server builds it (apps/server/src/database.ts connectionUrl): the url, with the user, password and name set. */
function connectionUrl(database, name = database.name) {
  const url = new URL(database.url);
  url.username = encodeURIComponent(database.username);
  url.password = encodeURIComponent(database.password);
  url.pathname = `/${name}`;
  return url.href;
}

async function withClient(url, fn) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function resetDatabase(database) {
  const name = pg.escapeIdentifier(database.name);
  await withClient(connectionUrl(database, 'postgres'), async (client) => {
    await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${name}`);
  });
  log(`database: ${database.name} re-created`);
}

/** The server's migration gate, without --advance-ref: that would rewrite tracked files under migrations/. */
function migrate(configDir) {
  const result = spawnSync('npx', ['tsx', 'src/scripts/db-gate.ts'], {
    cwd: server,
    stdio: 'inherit',
    env: { ...process.env, CONFIG_DIR: configDir, CONFIG_WRITE_BACK: 'false' },
  });
  if (result.status !== 0) throw new Error(`The migration gate failed (exit ${result.status})`);
  log('database: migrated');
}

/**
 * Loads the fixture, then reads back each open stint with its occupant and last stop: the Redis checkpoint is built from
 * them, so the two cannot disagree. A gate that skipped migrating (it exits 0 when it cannot connect) fails here, on the
 * fixture's first insert.
 */
async function loadFixture(database, mainSub) {
  const sql = readFileSync(path.join(frontend, 'e2e', 'Fixtures', 'database.sql'), 'utf8');
  return withClient(connectionUrl(database), async (client) => {
    await client.query("SELECT set_config('e2e.main_sub', $1, false)", [mainSub]);
    await client.query(sql);
    log('database: fixture loaded');
    const { rows } = await client.query(`
      SELECT s.session_key, s.car_idx, s.stint_no, s.driver_id, s.started_at, s.start_lap,
        o.driver_name, o.started_at AS occupied_at, p.exited_at AS last_exit_at, p.lap AS last_exit_lap
      FROM stints s
      JOIN car_occupancy o
        ON o.session_key = s.session_key AND o.car_idx = s.car_idx AND o.ended_at IS NULL
      LEFT JOIN LATERAL (
        SELECT exited_at, lap FROM pit_stops
        WHERE session_key = s.session_key AND car_idx = s.car_idx
        ORDER BY exited_at DESC LIMIT 1
      ) p ON true
      WHERE s.ended_at IS NULL`);
    return rows;
  });
}

/** As the server picks it (apps/server/src/redis.ts): REDIS_URL, here or in the server's .env, over the config. */
function redisUrlOf(config) {
  if (process.env.REDIS_URL) return process.env.REDIS_URL;
  const serverEnv = path.join(server, '.env');
  const fromFile = existsSync(serverEnv)
    ? parseEnv(readFileSync(serverEnv, 'utf8')).REDIS_URL
    : undefined;
  return fromFile ?? config.redis.url;
}

/**
 * The checkpoints the server restores a session from at start (apps/server/src/entities/checkpoint-store.ts): one
 * identity per session base, and each car's state, so the open stint and its driver carry on.
 */
async function seedRedis(url, keyPrefix, openStints) {
  const redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1 });
  await redis.connect();
  try {
    let removed = 0;
    for await (const keys of redis.scanStream({ match: `${keyPrefix}:*`, count: 500 })) {
      if (keys.length) removed += await redis.unlink(...keys);
    }
    log(`redis: ${removed} ${keyPrefix}:* keys removed`);

    const now = Date.now();
    for (const s of openStints) {
      const [base, sessionNum] = s.session_key.split(':');
      await redis.hset(`${keyPrefix}:session-identities`, {
        [base]: JSON.stringify({
          base,
          sessionNum: Number(sessionNum),
          key: s.session_key,
          clientId: null,
          savedAt: now,
        }),
      });
      await redis.hset(`${keyPrefix}:car-state:${s.session_key}`, {
        [String(s.car_idx)]: JSON.stringify({
          occupant: {
            id: s.driver_id,
            name: s.driver_name,
            startedAt: s.occupied_at.getTime(),
            midStint: false,
          },
          exit: s.last_exit_at ? { at: s.last_exit_at.getTime(), lap: s.last_exit_lap } : null,
          stint: {
            stintNo: s.stint_no,
            driverId: s.driver_id,
            startedAt: s.started_at.getTime(),
            startLap: s.start_lap,
          },
          lastStintNo: s.stint_no,
          onPit: false,
        }),
      });
      log(`redis: session ${s.session_key}, car ${s.car_idx} (${s.driver_name} in the car)`);
    }
  } finally {
    redis.disconnect();
  }
}

main().catch((err) => {
  // A refused connection is an AggregateError with an empty message; its causes say which address failed.
  const causes = err instanceof AggregateError ? err.errors.map((e) => e.message).join('; ') : '';
  console.error(`[e2e-prepare] ${(err instanceof Error && err.message) || causes || err}`);
  process.exit(1);
});
