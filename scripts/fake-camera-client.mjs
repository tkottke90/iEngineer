#!/usr/bin/env node
/**
 * Stand-in for the Tauri client's camera side, for developing the dashboard
 * without Windows/iRacing (Docs/Specs/contracts/camera.md):
 *   - refreshes iracing:client:presence every 2 s (EX 6)
 *   - answers every camera:command with a camera:ack
 *
 * Usage:
 *   node scripts/fake-camera-client.js [--status applied|rejected|unsupported|error] [--silent]
 *
 * --silent subscribes but never acks (exercises the hub's timeout path).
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
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const clientId = `fake-${randomUUID()}`;

const cmd = new Redis(REDIS_URL);
const sub = new Redis(REDIS_URL);

async function heartbeat() {
  const presence = {
    v: 1,
    clientId,
    platform: 'fake',
    cameraSupported: status !== 'unsupported',
    iracingConnected: true,
    ts: Date.now(),
  };
  await cmd.set('iracing:client:presence', JSON.stringify(presence), 'EX', 6);
}

await heartbeat();
setInterval(() => heartbeat().catch((e) => console.error('[fake] presence failed', e)), 2000);

await sub.subscribe('camera:command');
sub.on('message', async (_channel, raw) => {
  let command;
  try {
    command = JSON.parse(raw);
  } catch {
    command = {};
  }
  console.log('[fake] camera:command', command);
  if (silent) return;
  const ack = {
    v: 1,
    id: command.id ?? '',
    status,
    ...(status === 'applied' ? {} : { reason: `fake client configured to answer ${status}` }),
    clientId,
    ts: Date.now(),
  };
  await cmd.publish('camera:ack', JSON.stringify(ack));
  console.log('[fake] camera:ack', ack.status);
});

console.log(
  `[fake] client ${clientId} listening on camera:command (status=${status}${silent ? ', silent' : ''})`,
);
