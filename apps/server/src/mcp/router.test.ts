import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { AgentScope } from '@iracing-engineer/types';
import { expect } from 'chai';
import express from 'express';
import { TestTypes } from '../../test/helpers/test-types.js';
import { PreviewStore } from '../entities/overlays/previews.js';
import { OverlayRenderer } from '../entities/overlays/render.js';
import type { OverlayStore } from '../entities/overlays/store.js';
import { createMcpRouter } from './router.js';

const ME = 7;
const OTHER = 8;

const grants = (ownerId: number, viewers: number[] = []) => ({
  ownerId,
  ownerName: `user ${ownerId}`,
  ownerPublicId: `id${ownerId}`,
  viewers: { users: viewers.map((id) => ({ id, displayName: `user ${id}` })), groups: [] },
});

const file = (path: string, text: string) => ({
  path,
  content: Buffer.from(text),
  contentType: 'text/x-nunjucks; charset=utf-8',
  size: text.length,
  etag: `etag-${path}`,
  updatedAt: new Date(0).toISOString(),
});

function overlay(path: string, ownerId: number, viewers: number[] = []) {
  const files = new Map([['index.njk', file('index.njk', '<body>{{ player.name }}</body>')]]);
  return {
    meta: { id: 1, path, slug: path.split('/')[1], name: path, stylePath: null, pollMs: 500 },
    files,
    grants: grants(ownerId, viewers),
  };
}

const overlays = [
  overlay('me/mine', ME),
  overlay('o/shared', OTHER, [ME]),
  overlay('o/private', OTHER),
];
const byPath = new Map(overlays.map((o) => [o.meta.path, o]));

const store = {
  get: (path: string) => byPath.get(path),
  require: (path: string) => byPath.get(path)!,
  getStyle: () => undefined,
  list: () => overlays.map((o) => o.meta),
  listStyles: () => [],
  callerOf: (id: number) => ({ id, groups: [] }),
} as unknown as OverlayStore;

describe('MCP endpoint', () => {
  let server: Server;
  let url: URL;
  let scopes: AgentScope[];
  let tokenId = 0;
  let enabled = true;
  const previews = new PreviewStore();
  const logged: Record<string, unknown>[] = [];
  const clients: Client[] = [];

  before((done) => {
    const app = express();
    app.use(
      '/mcp',
      createMcpRouter({
        enabled: () => enabled,
        tokens: {
          verify: async (value) => (value === 'good' ? { tokenId, userId: ME, scopes } : null),
        },
        store: () => store,
        previews,
        renderer: new OverlayRenderer(),
        metricsList: async () => [],
        publicUrl: () => 'https://race.example',
        logger: {
          info: (_m: string, context: Record<string, unknown>) => logged.push(context),
          warn: () => {},
          error: () => {},
        } as never,
      }),
    );
    server = createServer(app).listen(0, '127.0.0.1', () => {
      url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
      done();
    });
  });

  after((done) => void server.close(done));

  beforeEach(() => {
    scopes = ['overlays:read'];
    tokenId++;
    enabled = true;
    logged.length = 0;
  });

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((c) => c.close()));
  });

  const connect = async () => {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: 'Bearer good' } },
      }),
    );
    clients.push(client);
    return client;
  };

  const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    return { isError: result.isError === true, text: result.content[0].text };
  };

  const toolNames = async (client: Client) => (await client.listTools()).tools.map((t) => t.name);

  const post = (headers: Record<string, string>, method = 'POST') =>
    fetch(url, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: method === 'POST' ? '{}' : undefined,
    });

  it(`should refuse a missing or bad token, another origin and other methods ${TestTypes.ORCHESTRATION}`, async () => {
    expect((await post({})).status).to.equal(401);
    expect((await post({ authorization: 'Bearer bad' })).status).to.equal(401);
    expect((await post({ cookie: 'access_token=good' })).status).to.equal(401);
    const good = { authorization: 'Bearer good' };
    expect((await post({ ...good, origin: 'https://evil.example' })).status).to.equal(403);
    expect((await post(good, 'GET')).status).to.equal(405);
    enabled = false;
    expect((await post(good)).status).to.equal(404);
  });

  it(`should offer only the reference to a token without overlay access ${TestTypes.ORCHESTRATION}`, async () => {
    scopes = ['live:read'];
    const client = await connect();

    expect(await toolNames(client)).to.deep.equal(['get_reference']);
    expect((await call(client, 'list_items')).isError).to.equal(true);
    expect((await call(client, 'get_reference', { topic: 'authoring' })).isError).to.equal(true);
    expect((await call(client, 'get_reference', { topic: 'fields' })).text).to.contain(
      'player.name',
    );
  });

  it(`should offer the read tools to read and write tokens ${TestTypes.ORCHESTRATION}`, async () => {
    for (const scope of ['overlays:read', 'overlays:write'] as const) {
      scopes = [scope];
      const client = await connect();

      expect(await toolNames(client)).to.deep.equal([
        'get_reference',
        'list_items',
        'get_item',
        'read_file',
        'preview',
      ]);
      const { resources } = await client.listResources();
      expect(resources.map((r) => r.uri)).to.include('iengineer://reference/authoring');
    }
  });

  it(`should show a user's own and shared overlays and no one else's ${TestTypes.ORCHESTRATION}`, async () => {
    const client = await connect();

    const list = JSON.parse((await call(client, 'list_items')).text) as {
      overlays: { path: string; access: string }[];
    };
    expect(list.overlays.map((o) => [o.path, o.access])).to.deep.equal([
      ['me/mine', 'owner'],
      ['o/shared', 'viewer'],
    ]);

    for (const tool of ['get_item', 'read_file', 'preview']) {
      const args =
        tool === 'preview'
          ? { overlay: 'o/private' }
          : { kind: 'overlay', path: 'o/private', file: 'index.njk' };
      const result = await call(client, tool, args);
      expect(result, tool).to.deep.include({ isError: true });
      expect(result.text).to.contain('not found');
    }
  });

  it(`should read a file with its etag and list files without their contents ${TestTypes.ORCHESTRATION}`, async () => {
    const client = await connect();

    const item = await call(client, 'get_item', { kind: 'overlay', path: 'me/mine' });
    expect(item.text).to.contain('index.njk').and.not.contain('player.name');
    expect(item.text).to.not.contain('viewers');

    const read = await call(client, 'read_file', {
      kind: 'overlay',
      path: 'me/mine',
      file: 'index.njk',
    });
    expect(JSON.parse(read.text)).to.deep.equal({
      file: 'index.njk',
      etag: 'etag-index.njk',
      content: '<body>{{ player.name }}</body>',
    });
    expect(logged.at(-1)).to.deep.equal({ tokenId, tool: 'read_file', outcome: 'ok' });
  });

  it(`should preview with sample data only and report template errors ${TestTypes.ORCHESTRATION}`, async () => {
    const client = await connect();

    const good = JSON.parse((await call(client, 'preview', { overlay: 'me/mine' })).text);
    expect(good.url).to.match(
      /^https:\/\/race\.example\/o\/_preview\/[a-f0-9]{16}\/\?source=sample$/,
    );
    expect(good.error).to.equal(null);

    const bad = JSON.parse(
      (await call(client, 'preview', { overlay: 'me/mine', buffers: { 'index.njk': '{% if %}' } }))
        .text,
    );
    expect(bad.error.file).to.equal('index.njk');
    // The same session is reused, and it belongs to no user, so it can never show a live session.
    expect(bad.url).to.equal(good.url);
    expect(previews.get(good.url.split('/')[5])!.userId).to.equal(null);
  });

  it(`should limit previews and calls per token ${TestTypes.ORCHESTRATION}`, async () => {
    const client = await connect();
    for (let i = 0; i < 20; i++) await call(client, 'preview', { overlay: 'me/mine' });
    expect((await call(client, 'preview', { overlay: 'me/mine' })).text).to.contain(
      'Too many previews',
    );

    tokenId++;
    const headers = { authorization: 'Bearer good' };
    for (let i = 0; i < 120; i++) await post(headers);
    expect((await post(headers)).status).to.equal(429);
  });
});
