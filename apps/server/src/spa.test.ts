import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { expect } from 'chai';
import { TestTypes } from '../test/helpers/test-types.js';
import { CLIENT_ROUTES, spaFallback } from './spa.js';

describe('spaFallback', () => {
  let dir: string;
  let server: Server;
  let base: string;

  before(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'spa-'));
    writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>app</title>');
    writeFileSync(path.join(dir, 'app.js'), 'console.log(1)');
    const app = express();
    app.use(express.static(dir));
    app.use(spaFallback(dir));
    app.use((_req, res) => void res.status(404).json({ message: 'not found' }));
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it(`should serve the app for a deep link ${TestTypes.EXTERNAL}`, async () => {
    for (const p of ['/', '/race-control', '/data-explorer/metrics/3']) {
      const res = await fetch(base + p);
      expect(res.status, p).to.equal(200);
      expect(await res.text(), p).to.contain('<title>app</title>');
    }
  });

  it(`should serve a real file as itself ${TestTypes.EXTERNAL}`, async () => {
    expect(await (await fetch(`${base}/app.js`)).text()).to.equal('console.log(1)');
  });

  it(`should leave the API, the socket and overlays to their own routes ${TestTypes.EXTERNAL}`, async () => {
    for (const p of ['/api/v1/nothing', '/ws', '/o/abc/page']) {
      expect((await fetch(base + p)).status, p).to.equal(404);
    }
  });

  it(`should 404 a missing asset and a non-GET ${TestTypes.EXTERNAL}`, async () => {
    expect((await fetch(`${base}/missing.js`)).status).to.equal(404);
    expect((await fetch(`${base}/race-control`, { method: 'POST' })).status).to.equal(404);
  });

  it(`should treat a path that only starts like a reserved one as a page ${TestTypes.UNIT}`, () => {
    expect(CLIENT_ROUTES.test('/overlays')).to.equal(true);
    expect(CLIENT_ROUTES.test('/api')).to.equal(false);
    expect(CLIENT_ROUTES.test('/mcp')).to.equal(false);
    expect(CLIENT_ROUTES.test('/apiary')).to.equal(true);
  });
});
