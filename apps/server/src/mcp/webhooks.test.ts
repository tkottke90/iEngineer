import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RaceEvent } from '@iracing-engineer/types';
import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { McpWebhookRow, McpWebhooksDao } from '../dao/mcp-webhooks.dao.js';
import { raceEvent } from './events.test.js';
import { AgentWebhooks, postTo, sign, type WebhookDeps } from './webhooks.js';

describe('agent webhooks', () => {
  let rows: Map<number, McpWebhookRow>;
  let publish: (event: RaceEvent) => void;
  let view: { sessionKey: string; carIdx: number | null } | null;
  let live: Set<string>;
  let userId: number | null;
  let posts: { url: string; headers: Record<string, string>; body: any }[];
  let answers: number[];
  let now: number;
  let webhooks: AgentWebhooks;

  const dao = {
    list: async () => [...rows.values()],
    find: async (id: number) => rows.get(id) ?? null,
    set: async (w: McpWebhookRow) => {
      const row = { ...w, createdAt: new Date(), lastDeliveryAt: null, lastStatus: null };
      rows.set(w.tokenId, row);
      return row;
    },
    delete: async (id: number) => rows.delete(id),
    delivered: async (id: number, at: Date, status: string) => {
      const row = rows.get(id);
      if (row) rows.set(id, { ...row, lastDeliveryAt: at, lastStatus: status });
    },
  } as unknown as McpWebhooksDao;

  /** Lets queued work and deliveries finish, then moves past the view cache. */
  const settle = async () => {
    for (let i = 0; i < 10; i++) {
      await webhooks.settled();
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    now += 10_000;
  };
  const sent = () => posts.map((p) => p.body.type);

  beforeEach(async () => {
    rows = new Map();
    view = { sessionKey: 'S1', carIdx: 3 };
    live = new Set(['S1']);
    userId = 7;
    posts = [];
    answers = [];
    now = 1_000_000;
    webhooks = new AgentWebhooks({
      dao: () => dao,
      userOf: async () => userId,
      subscribe: (listener) => {
        publish = listener;
        return () => undefined;
      },
      viewOf: async () => view,
      isLive: (key) => live.has(key),
      carsOf: () => ({ playerCar: 3, car: () => ({ carNumber: '13', driverName: 'Me' }) }),
      allowedHosts: () => [],
      resolve: async () => [{ address: '93.184.216.34', family: 4 }],
      post: async (target, headers, body) => {
        posts.push({ url: target.url.href, headers, body: JSON.parse(body) });
        return answers.shift() ?? 200;
      },
      clock: () => now,
      retryMs: [1, 1],
      syncMs: 1_000_000,
      logger: { warn: () => undefined } as unknown as WebhookDeps['logger'],
    });
    webhooks.start();
  });
  afterEach(() => webhooks.stop());

  it(`should send signed events of the viewed car, in order ${TestTypes.UNIT}`, async () => {
    const { secret } = await webhooks.set(1, 'https://agent.example/hook', []);
    await settle();
    publish(raceEvent('hero:pit_entry', { carIdx: 3 }));
    publish(raceEvent('hero:pit_entry', { carIdx: 5 }));
    publish(raceEvent('hero:pit_exit', { carIdx: 3 }));
    publish(raceEvent('session:flag_green', { sessionId: 'another' }));
    await settle();

    expect(sent()).to.deep.equal(['session:started', 'hero:pit_entry', 'hero:pit_exit']);
    const { headers, body } = posts[1]!;
    expect(body).to.include({ sessionKey: 'S1', carNumber: '13' });
    expect(headers['x-iengineer-signature']).to.equal(
      sign(secret, headers['x-iengineer-timestamp']!, JSON.stringify(body)),
    );
    expect(rows.get(1)!.lastStatus).to.equal('ok');
  });

  it(`should not miss the first event of a session on a view read just before it ${TestTypes.UNIT}`, async () => {
    view = null;
    await webhooks.set(1, 'https://agent.example/hook', []);
    await settle();
    await webhooks.sync();
    await webhooks.settled();
    view = { sessionKey: 'S1', carIdx: 3 };
    publish(raceEvent('session:flag_green'));
    await settle();

    expect(sent()).to.deep.equal(['session:started', 'session:flag_green']);
  });

  it(`should say when the session ends and keep the webhook for the next ${TestTypes.UNIT}`, async () => {
    await webhooks.set(1, 'https://agent.example/hook', []);
    await settle();
    await webhooks.sync();
    await webhooks.settled();
    view = null;
    publish(raceEvent('hero:lap_complete', { carIdx: 3 }));
    publish(raceEvent('session:phase_change', { payload: { from: 'Racing', to: 'PostRace' } }));
    await webhooks.settled();
    live.clear();
    await settle();
    await webhooks.sync();
    await settle();
    expect(sent()).to.deep.equal([
      'session:started',
      'hero:lap_complete',
      'session:phase_change',
      'session:ended',
    ]);

    live.add('S2');
    view = { sessionKey: 'S2', carIdx: 3 };
    await webhooks.sync();
    await settle();
    expect(sent().at(-1)).to.equal('session:started');
    expect(rows.has(1)).to.equal(true);
  });

  it(`should send nothing for a token that no longer works or a removed webhook ${TestTypes.UNIT}`, async () => {
    userId = null;
    await webhooks.set(1, 'https://agent.example/hook', []);
    await settle();
    publish(raceEvent('session:flag_green'));
    await settle();
    expect(posts).to.deep.equal([]);

    userId = 7;
    await webhooks.sync();
    await settle();
    await webhooks.remove(1);
    publish(raceEvent('session:flag_green'));
    await settle();
    expect(sent()).to.deep.equal(['session:started']);
  });

  it(`should try a failed delivery twice more and record why ${TestTypes.UNIT}`, async () => {
    answers = [500, 302, 503];
    await webhooks.set(1, 'https://agent.example/hook', []);
    await settle();

    expect(posts).to.have.length(3);
    expect(rows.get(1)!.lastStatus).to.equal('HTTP 503');
  });

  it(`should refuse a private address before storing it ${TestTypes.UNIT}`, async () => {
    const refused = await webhooks.set(1, 'https://127.0.0.1/hook', []).catch((e: Error) => e);

    expect((refused as Error).message).to.match(/not a public address/);
    expect(rows.size).to.equal(0);
  });

  it(`should connect to the checked address and not follow a redirect ${TestTypes.ORCHESTRATION}`, async () => {
    const seen: { host?: string; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        seen.push({ host: req.headers.host, body });
        res.writeHead(302, { location: 'http://127.0.0.1:1/' }).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const secretBody = createHmac('sha256', 'k').update('x').digest('hex');
    try {
      const status = await postTo(
        { url: new URL(`http://nowhere.invalid:${port}/hook`), address: '127.0.0.1', family: 4 },
        {},
        secretBody,
      );
      expect(status).to.equal(302);
      expect(seen).to.deep.equal([{ host: `nowhere.invalid:${port}`, body: secretBody }]);
    } finally {
      server.close();
    }
  });
});
