import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { expect } from 'chai';
import express, { type RequestHandler } from 'express';
import sinon from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { callRouter, passUser, refuseUser } from '../../test/helpers/router-harness.js';
import { error_middleware } from '../middleware/error_handler.js';
import { ClientReleaseUnavailableError, type ReleaseAsset } from '../entities/client-release.js';
import { createClientDownloadsRouter } from './client-downloads.js';

const DOWNLOAD = 'https://github.com/tkottke90/iEngineer/releases/download/v1.1.0';
const EXE: ReleaseAsset = {
  kind: 'exe',
  name: 'iRacing.Engineer_1.1.0_x64-setup.exe',
  size: 4076554,
  url: `${DOWNLOAD}/iRacing.Engineer_1.1.0_x64-setup.exe`,
};
const MSI: ReleaseAsset = {
  kind: 'msi',
  name: 'iRacing.Engineer_1.1.0_x64_en-US.msi',
  size: 6004736,
  url: `${DOWNLOAD}/iRacing.Engineer_1.1.0_x64_en-US.msi`,
};

const UNAVAILABLE = {
  status: 502,
  body: {
    message: 'GitHub could not be reached for the installers',
    details: { code: 'upstream_unavailable' },
  },
};

describe('client downloads router', () => {
  let release: { get: sinon.SinonStub };
  let fetch: sinon.SinonStub;

  const router = (requireUser: RequestHandler = passUser) =>
    createClientDownloadsRouter({
      requireUser,
      release,
      fetch: fetch as unknown as typeof globalThis.fetch,
      version: '1.1.0',
    }) as unknown as RequestHandler;

  beforeEach(() => {
    release = { get: sinon.stub().resolves([EXE, MSI]) };
    fetch = sinon.stub();
  });

  afterEach(() => sinon.restore());

  describe('GET /', () => {
    it(`should answer 401 and not look up the release when signed out ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(refuseUser), {}, 'GET', '/');

      expect(result.status).to.equal(401);
      expect(release.get.called).to.equal(false);
    });

    it(`should answer the server's version and the installers without their GitHub URLs ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), {}, 'GET', '/');

      expect(result).to.deep.equal({
        status: 200,
        body: {
          version: '1.1.0',
          files: [
            { kind: 'exe', name: 'iRacing.Engineer_1.1.0_x64-setup.exe', size: 4076554 },
            { kind: 'msi', name: 'iRacing.Engineer_1.1.0_x64_en-US.msi', size: 6004736 },
          ],
        },
      });
    });

    it(`should answer no files when the release has no installers ${TestTypes.ORCHESTRATION}`, async () => {
      release.get.resolves([]);

      const result = await callRouter(router(), {}, 'GET', '/');

      expect(result).to.deep.equal({ status: 200, body: { version: '1.1.0', files: [] } });
    });

    it(`should answer 502 upstream_unavailable when GitHub cannot be asked ${TestTypes.ORCHESTRATION}`, async () => {
      release.get.rejects(new ClientReleaseUnavailableError('GitHub answered 500'));

      const result = await callRouter(router(), {}, 'GET', '/');

      expect(result).to.deep.equal(UNAVAILABLE);
    });
  });

  describe('GET /:kind', () => {
    it(`should answer 401 and not look up the release when signed out ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(refuseUser), {}, 'GET', '/exe');

      expect(result.status).to.equal(401);
      expect(release.get.called).to.equal(false);
    });

    it(`should answer 404 unknown_kind and not look up the release for another kind ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), {}, 'GET', '/zip');

      expect(result).to.deep.equal({
        status: 404,
        body: { message: 'There is no installer called zip', details: { code: 'unknown_kind' } },
      });
      expect(release.get.called).to.equal(false);
    });

    it(`should answer 404 not_published and not fetch when the release lacks the kind ${TestTypes.ORCHESTRATION}`, async () => {
      release.get.resolves([MSI]);

      const result = await callRouter(router(), {}, 'GET', '/exe');

      expect(result).to.deep.equal({
        status: 404,
        body: {
          message: 'Version 1.1.0 has no exe installer yet',
          details: { code: 'not_published' },
        },
      });
      expect(fetch.called).to.equal(false);
    });

    it(`should answer 502 upstream_unavailable and not fetch when GitHub cannot be asked ${TestTypes.ORCHESTRATION}`, async () => {
      release.get.rejects(new ClientReleaseUnavailableError('GitHub answered 500'));

      const result = await callRouter(router(), {}, 'GET', '/exe');

      expect(result).to.deep.equal(UNAVAILABLE);
      expect(fetch.called).to.equal(false);
    });
  });

  // The download pipes into the response, which the harness's plain object cannot take: these run a real server.
  describe('GET /:kind streaming', () => {
    let server: Server;
    let base: string;

    beforeEach(async () => {
      const app = express();
      app.logger = { warn: sinon.stub(), error: sinon.stub() } as unknown as typeof app.logger;
      app.use(router());
      app.use(error_middleware);
      server = app.listen(0, '127.0.0.1');
      await new Promise((resolve) => server.once('listening', resolve));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterEach(() => {
      server.closeAllConnections();
      server.close();
    });

    it(`should fetch the asset's GitHub URL following redirects ${TestTypes.EXTERNAL}`, async () => {
      fetch.resolves(new Response('MZ'));

      await (await globalThis.fetch(`${base}/exe`)).arrayBuffer();

      expect(fetch.callCount).to.equal(1);
      const [url, init] = fetch.firstCall.args;
      expect(url).to.equal(EXE.url);
      expect(init.redirect).to.equal('follow');
      expect(init.signal).to.be.instanceOf(AbortSignal);
    });

    it(`should stream the exe as an attachment with its own type and length ${TestTypes.EXTERNAL}`, async () => {
      fetch.resolves(
        new Response('MZ-installer-bytes', {
          headers: { 'content-type': 'application/octet-stream', 'content-length': '18' },
        }),
      );

      const res = await globalThis.fetch(`${base}/exe`);

      expect(res.status).to.equal(200);
      expect(res.headers.get('content-type')).to.equal(
        'application/vnd.microsoft.portable-executable',
      );
      expect(res.headers.get('content-length')).to.equal('18');
      expect(res.headers.get('content-disposition')).to.equal(
        'attachment; filename="iRacing.Engineer_1.1.0_x64-setup.exe"',
      );
      expect(res.headers.get('cache-control')).to.equal('private');
      expect(await res.text()).to.equal('MZ-installer-bytes');
    });

    it(`should stream the msi with the msi type ${TestTypes.EXTERNAL}`, async () => {
      fetch.resolves(new Response('msi-bytes'));

      const res = await globalThis.fetch(`${base}/msi`);

      expect(res.headers.get('content-type')).to.equal('application/x-msi');
      expect(res.headers.get('content-disposition')).to.equal(
        'attachment; filename="iRacing.Engineer_1.1.0_x64_en-US.msi"',
      );
      expect(await res.text()).to.equal('msi-bytes');
    });

    it(`should answer 502 upstream_unavailable when GitHub answers 404 for the asset ${TestTypes.EXTERNAL}`, async () => {
      fetch.resolves(new Response('Not Found', { status: 404 }));

      const res = await globalThis.fetch(`${base}/exe`);

      expect({ status: res.status, body: await res.json() }).to.deep.equal(UNAVAILABLE);
    });

    it(`should answer 502 upstream_unavailable when GitHub cannot be reached for the asset ${TestTypes.EXTERNAL}`, async () => {
      fetch.rejects(new TypeError('fetch failed'));

      const res = await globalThis.fetch(`${base}/exe`);

      expect({ status: res.status, body: await res.json() }).to.deep.equal(UNAVAILABLE);
    });

    it(`should abort the GitHub transfer when the browser cancels the download ${TestTypes.EXTERNAL}`, async () => {
      let upstream: AbortSignal | undefined;
      // A body that sends one chunk and then never ends, like a slow transfer.
      fetch.callsFake((_url: string, init: RequestInit) => {
        upstream = init.signal ?? undefined;
        return Promise.resolve(
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('MZ'));
              },
            }),
          ),
        );
      });
      const browser = new AbortController();

      const res = await globalThis.fetch(`${base}/exe`, { signal: browser.signal });
      await res.body!.getReader().read();
      browser.abort();
      await new Promise<void>((resolve) => upstream!.addEventListener('abort', () => resolve()));

      expect(upstream!.aborted).to.equal(true);
    });

    it(`should cut the download short when GitHub fails mid-transfer ${TestTypes.EXTERNAL}`, async () => {
      fetch.resolves(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('MZ'));
              controller.error(new Error('connection reset'));
            },
          }),
          { headers: { 'content-length': '18' } },
        ),
      );

      // The socket can close before or after the headers arrive; either way the download fails.
      const error = await globalThis
        .fetch(`${base}/exe`)
        .then((res) => res.text())
        .catch((e: unknown) => e);

      expect(error).to.be.instanceOf(Error);
    });
  });
});
