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
import { OverlayError } from '../entities/overlays/files.js';
import type { OverlayStore } from '../entities/overlays/store.js';
import type { LiveRead } from './live.js';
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

/** Every write the tools ask of the store, as [method, ...arguments]. */
const writes: unknown[][] = [];
const record =
  (method: string) =>
  async (...args: unknown[]) => {
    writes.push([method, ...args]);
    return { path: 'me/new', etag: 'next' };
  };
const saveFile =
  (method: string) =>
  async (path: string, file: string, content: Buffer, etag: string | null, by: string) => {
    if ((byPath.get(path)?.files.get(file)?.etag ?? null) !== etag) {
      throw new OverlayError('conflict', 'changed elsewhere');
    }
    writes.push([method, path, file, content.toString(), by]);
    return { path: file, etag: 'next' };
  };

const store = {
  saveFile: saveFile('saveFile'),
  saveStyleFile: saveFile('saveStyleFile'),
  userOf: (id: number) => ({ id, publicId: 'me', displayName: 'Me', groups: [] }),
  create: record('create'),
  createStyle: record('createStyle'),
  duplicate: record('duplicate'),
  duplicateStyle: record('duplicateStyle'),
  updateSettings: record('updateSettings'),
  updateStyle: record('updateStyle'),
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
  let publicUrl: string | null;
  const previews = new PreviewStore();
  const logged: Record<string, unknown>[] = [];
  let live: LiveRead | null;
  const liveAsked: number[] = [];
  const waits: Record<string, unknown>[] = [];
  const hooks: number[] = [];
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
        live: async (userId) => {
          liveAsked.push(userId);
          return live;
        },
        events: {
          wait: async (request) => {
            waits.push({ ...request });
            return { events: [], cursor: 'c1' };
          },
        },
        webhooks: {
          set: async (tokenId, url, types) => {
            hooks.push(tokenId);
            return {
              webhook: { url, types: [...types], lastDeliveryAt: null, lastStatus: null },
              secret: 's',
            };
          },
          get: async () => null,
          remove: async (tokenId) => hooks.includes(tokenId),
        },
        publicUrl: () => publicUrl,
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
    publicUrl = 'https://race.example';
    logged.length = 0;
    writes.length = 0;
    live = null;
    liveAsked.length = 0;
    waits.length = 0;
    hooks.length = 0;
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

    expect(await toolNames(client)).to.have.members([
      'get_event_webhook',
      'get_live',
      'get_reference',
      'remove_event_webhook',
      'set_event_webhook',
      'wait_for_events',
    ]);
    expect((await call(client, 'list_items')).isError).to.equal(true);
    expect((await call(client, 'get_reference', { topic: 'authoring' })).isError).to.equal(true);
    expect((await call(client, 'get_reference', { topic: 'fields' })).text).to.contain(
      'player.name',
    );
  });

  it(`should offer each scope its own tools ${TestTypes.ORCHESTRATION}`, async () => {
    const read = ['get_reference', 'list_items', 'get_item', 'read_file', 'preview'];
    const write = ['create_item', 'duplicate_item', 'write_file', 'edit_file', 'update_settings'];
    for (const [scope, expected] of [
      ['overlays:read', read],
      ['overlays:write', [...read, ...write]],
    ] as const) {
      scopes = [scope];
      const client = await connect();

      expect(await toolNames(client)).to.deep.equal(expected);
      const { resources } = await client.listResources();
      expect(resources.map((r) => r.uri)).to.include('iengineer://reference/authoring');
    }
    scopes = ['overlays:read'];
    const reader = await connect();
    const refused = await call(reader, 'write_file', {
      kind: 'overlay',
      path: 'me/mine',
      file: 'index.njk',
      content: 'x',
      expectedEtag: 'etag-index.njk',
    });
    expect(refused.isError).to.equal(true);
    expect(writes).to.deep.equal([]);
  });

  const target = { kind: 'overlay', path: 'me/mine', file: 'index.njk' };

  it(`should write and edit its user's own files as the agent ${TestTypes.ORCHESTRATION}`, async () => {
    scopes = ['overlays:write'];
    const client = await connect();

    await call(client, 'write_file', { ...target, content: 'new', expectedEtag: 'etag-index.njk' });
    await call(client, 'edit_file', {
      ...target,
      expectedEtag: 'etag-index.njk',
      // A `$` pattern stays as typed.
      edits: [{ old: 'player.name', new: "player.number $& $'" }],
    });

    expect(writes).to.deep.equal([
      ['saveFile', 'me/mine', 'index.njk', 'new', 'agent'],
      ['saveFile', 'me/mine', 'index.njk', "<body>{{ player.number $& $' }}</body>", 'agent'],
    ]);
  });

  it(`should save nothing for a stale etag, an ambiguous edit, a binary file or another's item ${TestTypes.ORCHESTRATION}`, async () => {
    scopes = ['overlays:write'];
    const client = await connect();
    const write = { ...target, content: 'x', expectedEtag: 'etag-index.njk' };
    const edit = (old: string, expectedEtag = 'etag-index.njk') => ({
      ...target,
      expectedEtag,
      edits: [{ old, new: 'x' }],
    });

    for (const [tool, args, message] of [
      ['write_file', { ...write, expectedEtag: 'old' }, 'changed elsewhere'],
      ['write_file', { ...write, file: 'logo.png' }, 'Only text files'],
      ['edit_file', edit('player', 'old'), 'Read it again'],
      ['edit_file', edit('body'), 'exactly once'],
      ['edit_file', edit('nowhere'), 'exactly once'],
      ['write_file', { ...write, path: 'o/shared' }, 'owner can change it'],
      ['write_file', { ...write, path: 'o/private' }, 'not found'],
      ['update_settings', { kind: 'overlay', path: 'o/shared', name: 'x' }, 'owner can change it'],
    ] as const) {
      const result = await call(client, tool, args);
      expect(result.isError, message).to.equal(true);
      expect(result.text).to.contain(message);
    }
    expect(writes).to.deep.equal([]);
  });

  it(`should create and copy items as its user and change only the settings given ${TestTypes.ORCHESTRATION}`, async () => {
    scopes = ['overlays:write'];
    const client = await connect();

    await call(client, 'create_item', { kind: 'overlay', slug: 'new', name: 'New' });
    await call(client, 'duplicate_item', {
      kind: 'overlay',
      path: 'o/shared',
      slug: 'copy',
      name: 'Copy',
    });
    await call(client, 'update_settings', {
      kind: 'overlay',
      path: 'me/mine',
      width: null,
      pollMs: 1000,
      slug: 'ignored',
    });
    const hidden = await call(client, 'duplicate_item', {
      kind: 'overlay',
      path: 'o/private',
      slug: 'copy',
      name: 'Copy',
    });

    const me = { id: ME, publicId: 'me', displayName: 'Me', groups: [] };
    expect(writes).to.deep.equal([
      ['create', { slug: 'new', name: 'New', width: null, height: null, owner: me }],
      ['duplicate', 'o/shared', 'copy', 'Copy', me],
      ['updateSettings', 'me/mine', { width: null, pollMs: 1000 }],
    ]);
    expect(hidden.text).to.contain('not found');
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

  it(`should link a preview at the address the agent used when no public one is set ${TestTypes.ORCHESTRATION}`, async () => {
    publicUrl = null;
    const client = await connect();

    const preview = JSON.parse((await call(client, 'preview', { overlay: 'me/mine' })).text);

    expect(preview.url.startsWith(`${url.origin}/o/_preview/`), preview.url).to.equal(true);
  });

  const car = (carIdx: number, position: number | null) => ({
    carIdx,
    position,
    name: `d${carIdx}`,
  });
  const liveRead = () =>
    ({
      context: {
        meta: { generatedAt: 5, ageMs: 40, stale: false },
        session: { trackName: 'Spa' },
        player: car(3, 3),
        standings: [car(1, 1), car(2, 2), car(3, 3), car(4, 4), car(5, 5), car(6, null)],
        battles: [],
        metrics: {},
        telemetry: null,
        laps: null,
        fuel: null,
      },
      strategy: null,
    }) as unknown as LiveRead;

  it(`should answer no_session without a live view, never sample data ${TestTypes.ORCHESTRATION}`, async () => {
    scopes = ['live:read'];
    const client = await connect();

    expect(JSON.parse((await call(client, 'get_live')).text)).to.deep.equal({
      status: 'no_session',
    });
    expect(liveAsked).to.deep.equal([ME]);
  });

  it(`should answer only the sections asked for ${TestTypes.ORCHESTRATION}`, async () => {
    scopes = ['live:read'];
    live = liveRead();
    const client = await connect();

    const first = JSON.parse((await call(client, 'get_live')).text);
    expect(Object.keys(first)).to.deep.equal(['meta', 'session', 'player']);
    expect(first.player).to.deep.include({ carIdx: 3, telemetry: null, fuel: null });

    const near = JSON.parse(
      (await call(client, 'get_live', { sections: ['nearby', 'strategy'], nearby: 1 })).text,
    );
    expect(Object.keys(near)).to.deep.equal(['meta', 'nearby', 'strategy']);
    expect(near.nearby).to.deep.equal({ ahead: [car(2, 2)], behind: [car(4, 4)] });
    expect(near.strategy).to.equal(null);
  });

  it(`should offer get_live only with live:read ${TestTypes.ORCHESTRATION}`, async () => {
    scopes = ['overlays:write'];
    live = liveRead();
    const client = await connect();

    expect(await toolNames(client)).to.not.include('get_live');
    expect((await call(client, 'get_live')).isError).to.equal(true);
    expect(liveAsked).to.deep.equal([]);
  });

  it(`should wait and set a webhook for the calling token only ${TestTypes.ORCHESTRATION}`, async () => {
    scopes = ['live:read'];
    const client = await connect();

    expect(
      JSON.parse((await call(client, 'wait_for_events', { cursor: 'c0', userId: 99 })).text),
    ).to.deep.equal({ events: [], cursor: 'c1' });
    expect(waits[0]).to.include({ userId: ME, cursor: 'c0', seconds: 50 });

    const set = await call(client, 'set_event_webhook', { url: 'https://agent.example/h' });
    expect(JSON.parse(set.text)).to.include({ secret: 's' });
    expect(hooks).to.deep.equal([waits[0]!.tokenId]);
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
