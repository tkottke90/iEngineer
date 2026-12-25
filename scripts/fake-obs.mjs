#!/usr/bin/env node
/**
 * Stand-in for OBS's WebSocket server (obs-websocket 5), for developing and testing OBS control without OBS
 * (Docs/Specs/obs-connection.md). It speaks only the requests and events the client uses.
 *
 * Usage:
 *   node scripts/fake-obs.mjs [--port 4455] [--password secret]
 *
 * Type a scene's name and press Enter to switch it "in OBS".
 */
import { createHash, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';

const sha = (text) => createHash('sha256').update(text).digest('base64');

/** Starts the fake; `port` 0 picks a free one. */
export function startFakeObs({ port = 4455, password = '' } = {}) {
  /** Top first, as OBS shows them; the protocol numbers them from the bottom. */
  const scenes = ['Race Cam', 'Pit Lane', 'Interview', 'Break'];
  const transitions = [
    { transitionName: 'Cut', transitionFixed: true },
    { transitionName: 'Fade', transitionFixed: false },
  ];
  const obs = { scene: scenes[0], transition: 'Fade', duration: 300 };
  const server = new WebSocketServer({ port, host: '127.0.0.1' });
  const identified = new Set();

  const send = (ws, op, d) => ws.send(JSON.stringify({ op, d }));
  const emit = (eventType, eventData) => {
    for (const ws of identified) send(ws, 5, { eventType, eventData });
  };
  const fixed = () => transitions.find((t) => t.transitionName === obs.transition).transitionFixed;

  function setScene(name) {
    if (!scenes.includes(name)) return false;
    obs.scene = name;
    emit('CurrentProgramSceneChanged', { sceneName: name });
    return true;
  }

  const requests = {
    GetVersion: () => ({ obsWebSocketVersion: '5.5.0', rpcVersion: 1 }),
    GetSceneList: () => ({
      currentProgramSceneName: obs.scene,
      scenes: scenes
        .map((sceneName, i) => ({ sceneName, sceneIndex: scenes.length - 1 - i }))
        .reverse(),
    }),
    GetSceneTransitionList: () => ({ currentSceneTransitionName: obs.transition, transitions }),
    GetCurrentSceneTransition: () => ({
      transitionName: obs.transition,
      transitionDuration: fixed() ? null : obs.duration,
    }),
    SetCurrentSceneTransition: ({ transitionName }) => {
      if (!transitions.some((t) => t.transitionName === transitionName))
        return 'No such transition';
      obs.transition = transitionName;
      emit('CurrentSceneTransitionChanged', { transitionName });
    },
    SetCurrentSceneTransitionDuration: ({ transitionDuration }) => {
      obs.duration = transitionDuration;
      emit('CurrentSceneTransitionDurationChanged', { transitionDuration });
    },
    SetCurrentProgramScene: ({ sceneName }) => (setScene(sceneName) ? undefined : 'No such scene'),
  };

  server.on('connection', (ws) => {
    const salt = randomBytes(32).toString('base64');
    const challenge = randomBytes(32).toString('base64');
    send(ws, 0, {
      obsWebSocketVersion: '5.5.0',
      rpcVersion: 1,
      ...(password ? { authentication: { salt, challenge } } : {}),
    });
    ws.on('close', () => identified.delete(ws));
    ws.on('message', (raw) => {
      const { op, d } = JSON.parse(String(raw));
      if (op === 1) {
        if (password && d.authentication !== sha(sha(password + salt) + challenge)) {
          return ws.close(4009, 'Authentication failed');
        }
        identified.add(ws);
        return send(ws, 2, { negotiatedRpcVersion: 1 });
      }
      if (op !== 6 || !identified.has(ws)) return;
      const handle = requests[d.requestType];
      const answer = handle ? handle(d.requestData ?? {}) : 'Unknown request';
      const failed = typeof answer === 'string';
      send(ws, 7, {
        requestType: d.requestType,
        requestId: d.requestId,
        requestStatus: failed
          ? { result: false, code: 600, comment: answer }
          : { result: true, code: 100 },
        ...(!failed && answer ? { responseData: answer } : {}),
      });
    });
  });

  return {
    server,
    state: obs,
    setScene,
    listening: new Promise((resolve) => server.once('listening', () => resolve(server.address()))),
    close: () =>
      new Promise((resolve) => {
        for (const ws of server.clients) ws.terminate();
        server.close(resolve);
      }),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const opt = (name, def) => {
    const i = args.indexOf(`--${name}`);
    return i === -1 ? def : args[i + 1];
  };
  const fake = startFakeObs({ port: Number(opt('port', 4455)), password: opt('password', '') });
  const { port } = await fake.listening;
  console.log(`[fake-obs] listening on ws://127.0.0.1:${port}`);
  createInterface({ input: process.stdin }).on('line', (line) => {
    console.log(
      fake.setScene(line.trim()) ? `[fake-obs] on air: ${line.trim()}` : '[fake-obs] no such scene',
    );
  });
}
