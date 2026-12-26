#!/usr/bin/env node
/**
 * Stand-in for the Tauri client's camera side, for developing the dashboard
 * without Windows/iRacing (Docs/Specs/contracts/camera.md):
 *   - refreshes iracing:client:presence:<clientId> every 2 s (EX 6)
 *   - answers camera:command addressed to it with a camera:ack, and ignores
 *     commands addressed to another client
 *   - behaves like the real client's opt-in and in-car guard
 *
 * Usage:
 *   node scripts/fake-camera-client.mjs [--client-id ID] [--status applied|rejected|unsupported|error]
 *       [--camera-enabled true|false] [--in-car] [--no-refuse-while-driving] [--silent]
 *
 * Run several with different --client-id values to simulate a team.
 *
 *   --client-id ID              this client's id [fake-<uuid>]
 *   --camera-enabled BOOL       the user's opt-in [true]; false answers `disabled`
 *   --in-car                    the driver is in the car (presence.inCar)
 *   --no-refuse-while-driving   move the view even while in the car
 *   --silent                    subscribe but never ack (exercises the hub's timeout)
 *   --obs                       also report a made-up OBS and answer its switch requests (contracts/obs.md). The
 *                               web app shows it only if --client-id is registered to you.
 */
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? def : args[i + 1];
};
const status = opt('status', 'applied');
const silent = args.includes('--silent');
const cameraEnabled = opt('camera-enabled', 'true') !== 'false';
const inCar = args.includes('--in-car');
const refuseWhileDriving = !args.includes('--no-refuse-while-driving');
// Redis's default user is off (infra/redis/start.sh), so this signs in as the shared dev client user, with a racing
// PC's permissions. Set REDIS_URL to use another.
const REDIS_URL =
  process.env.REDIS_URL ?? 'redis://iracing-client:iracing-client-dev@localhost:6379';
const clientId = opt('client-id', `fake-${randomUUID()}`);

let uiVisible = true;
const cmd = new Redis(REDIS_URL);
const sub = new Redis(REDIS_URL);

async function heartbeat() {
  const presence = {
    v: 1,
    clientId,
    platform: 'fake',
    cameraSupported: status !== 'unsupported',
    cameraEnabled,
    inCar,
    iracingConnected: true,
    uiVisible,
    followSupported: true,
    ts: Date.now(),
  };
  await cmd.set(`iracing:client:presence:${clientId}`, JSON.stringify(presence), 'EX', 6);
}

await heartbeat();
setInterval(() => heartbeat().catch((e) => console.error('[fake] presence failed', e)), 2000);

/** The status and reason the real client would answer with. */
function answer() {
  if (!cameraEnabled) return { status: 'rejected', reason: 'disabled' };
  if (refuseWhileDriving && inCar) return { status: 'rejected', reason: 'driving' };
  return {
    status,
    ...(status === 'applied' ? {} : { reason: `fake client configured to answer ${status}` }),
  };
}

await sub.subscribe('camera:command');
sub.on('message', async (_channel, raw) => {
  let command;
  try {
    command = JSON.parse(raw);
  } catch {
    command = {};
  }
  if (command.targetClientId !== clientId) return; // addressed to another client
  console.log('[fake] camera:command', command);
  if (silent) return;
  const ack = { v: 1, id: command.id ?? '', ...answer(), clientId, ts: Date.now() };
  if (ack.status === 'applied' && command.action?.endsWith('_ui')) {
    uiVisible = command.action === 'show_ui';
    await heartbeat();
  }
  await cmd.publish('camera:ack', JSON.stringify(ack));
  console.log('[fake] camera:ack', ack.status, ack.reason ?? '');
});

console.log(
  `[fake] client ${clientId} listening on camera:command (status=${status}, camera ${cameraEnabled ? 'enabled' : 'disabled'}${inCar ? ', in car' : ''}${silent ? ', silent' : ''})`,
);

if (args.includes('--obs')) {
  const obs = {
    v: 1,
    status: 'connected',
    computerName: 'FAKE-PC',
    currentScene: 'Race Cam',
    scenes: ['Race Cam', 'Pit Lane', 'Interview', 'Break'],
    transitions: ['Cut', 'Fade'],
    currentTransition: 'Fade',
    transitionDurationMs: 300,
  };
  const report = () => cmd.publish(`obs:state:${clientId}`, JSON.stringify(obs));
  const obsSub = new Redis(REDIS_URL);
  await obsSub.subscribe(`obs:command:${clientId}`);
  obsSub.on('message', async (_channel, raw) => {
    const command = JSON.parse(raw);
    console.log('[fake] obs:command', command);
    if (silent) return;
    obs.currentScene = command.scene;
    obs.currentTransition = command.transition ?? obs.currentTransition;
    obs.transitionDurationMs = command.durationMs ?? obs.transitionDurationMs;
    await report();
    const ack = { v: 1, id: command.id, status: 'applied' };
    await cmd.publish(`obs:ack:${clientId}`, JSON.stringify(ack));
  });
  await report();
  setInterval(() => report().catch((e) => console.error('[fake] obs state failed', e)), 2000);
}
