// Runs inside the browser container (shots/run.mjs): the Playwright server, and a forwarder that makes the host's Vite
// answer on the container's own localhost. The browser then sees the same origin as on a developer's machine.
// Playwright's `exposeNetwork` would do this too, but under amd64 emulation it made connecting take 20 to 35 s.
import net from 'node:net';

const port = Number(process.env.SHOTS_APP_PORT);

net
  .createServer((browser) => {
    const host = net.connect(port, 'host.docker.internal');
    browser.on('error', () => host.destroy());
    host.on('error', () => browser.destroy());
    browser.pipe(host).pipe(browser);
  })
  .listen(port);

process.argv = [
  process.argv[0],
  '/playwright-core/cli.js',
  'run-server',
  '--port',
  '3333',
  '--host',
  '0.0.0.0',
];
await import('/playwright-core/cli.js');
