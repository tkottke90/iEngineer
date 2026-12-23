// A clock the e2e suites can move forward, loaded into the API server only (`--import`, in playwright.config.ts). A
// repair of half an hour can be shown mid-way without waiting for it: the simulator skips the repair ahead and asks
// this clock to skip the same time (`POST /skip?ms=…`), and the suite moves the browser's clock to match
// (Docs/Specs/schedule-incident-panel.md §9). The server stamps its race events and works out "now" from Date, so
// moving Date moves what it believes the time is. Nothing else in the process changes: timers still run in real time.
//
//   POST /skip?ms=N   move the clock forward by N ms (a negative N moves it back)
//   POST /reset       back to the real time
//   GET  /            { skewMs }
//
// The port is E2E_CLOCK_PORT [3198]. Wrapper processes (npx, tsx) load this too and must neither patch their Date nor
// take the port, so only the process running server.ts does.
import http from 'node:http';
import path from 'node:path';

if (path.basename(process.argv[1] ?? '') === 'server.ts') {
  const RealDate = Date;
  let skewMs = 0;
  const now = () => RealDate.now() + skewMs;

  // A proxy, so `new Date()`, `Date.now()` and `Date()` read the skewed clock and everything else (parsing, `instanceof`,
  // the prototype) stays the real Date's.
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget),
    get: (target, prop, receiver) => (prop === 'now' ? now : Reflect.get(target, prop, receiver)),
    apply: () => new RealDate(now()).toString(),
  });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://clock');
    if (req.method === 'POST' && url.pathname === '/skip') {
      const ms = Number(url.searchParams.get('ms'));
      if (!Number.isFinite(ms)) {
        res.writeHead(400).end('ms must be a number');
        return;
      }
      skewMs += ms;
    } else if (req.method === 'POST' && url.pathname === '/reset') {
      skewMs = 0;
    } else if (req.method !== 'GET') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ skewMs }));
  });
  server.on('error', (err) => console.error(`[e2e clock] ${err.message}`));
  server.listen(Number(process.env.E2E_CLOCK_PORT ?? 3198), '127.0.0.1');
  // The server's own sockets keep the process alive; this one must not.
  server.unref();
}
