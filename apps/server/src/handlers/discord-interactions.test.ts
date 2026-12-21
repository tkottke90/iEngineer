import { expect } from 'chai';
import { restore, stub, type SinonStub } from 'sinon';
import { InteractionResponseType } from 'discord-api-types/v10';
import { testApplicationKeys } from '../../test/helpers/discord.js';
import { callRouter } from '../../test/helpers/router-harness.js';
import { TestTypes } from '../../test/helpers/test-types.js';
import { createDiscordInteractionsRouter } from './discord-interactions.js';

const APP_ID = '1111111111111111111';

describe('POST /api/v1/discord/interactions/:applicationId', () => {
  const keys = testApplicationKeys();
  const router = createDiscordInteractionsRouter();
  let botByApplication: SinonStub;
  let markEndpointVerified: SinonStub;
  let dispatch: SinonStub;
  let app: Record<string, unknown>;
  const bot = { userId: 7, applicationId: APP_ID, publicKey: keys.publicKeyHex };

  beforeEach(() => {
    botByApplication = stub().callsFake(async (id: string) => (id === APP_ID ? bot : null));
    markEndpointVerified = stub().resolves();
    dispatch = stub().resolves({ type: InteractionResponseType.UpdateMessage, data: {} });
    app = { discord: { bots: { botByApplication, markEndpointVerified }, features: { dispatch } } };
  });

  afterEach(() => restore());

  /** A request as Discord sends it: the raw body, signed. */
  function signed(payload: unknown, sign = keys.sign) {
    const body = Buffer.from(JSON.stringify(payload));
    const { signature, timestamp } = sign(body);
    return {
      body,
      headers: { 'X-Signature-Ed25519': signature, 'X-Signature-Timestamp': timestamp },
    };
  }

  it(`should answer Discord's PING with PONG and record that the endpoint is reached ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router, app, 'POST', `/${APP_ID}`, signed({ type: 1 }));

    expect(res).to.deep.equal({ status: 200, body: { type: InteractionResponseType.Pong } });
    expect(markEndpointVerified.firstCall.args).to.deep.equal([7]);
  });

  it(`should hand a button click to the features and answer with theirs ${TestTypes.ORCHESTRATION}`, async () => {
    const interaction = { type: 3, token: 't', data: { custom_id: 'test:1', component_type: 2 } };

    const res = await callRouter(router, app, 'POST', `/${APP_ID}`, signed(interaction));

    expect(res.status).to.equal(200);
    expect(res.body).to.deep.equal({ type: InteractionResponseType.UpdateMessage, data: {} });
    expect(dispatch.firstCall.args).to.deep.equal([bot, interaction]);
  });

  it(`should refuse a bad signature before reading the body ${TestTypes.ORCHESTRATION}`, async () => {
    const request = signed({ type: 1 }, testApplicationKeys().sign);

    const res = await callRouter(router, app, 'POST', `/${APP_ID}`, request);

    expect(res.status).to.equal(401);
    expect(markEndpointVerified.called).to.equal(false);
  });

  it(`should refuse a body changed after signing ${TestTypes.ORCHESTRATION}`, async () => {
    const request = signed({ type: 1 });

    const res = await callRouter(router, app, 'POST', `/${APP_ID}`, {
      ...request,
      body: Buffer.from(JSON.stringify({ type: 3 })),
    });

    expect(res.status).to.equal(401);
  });

  it(`should refuse a request without the signature headers ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router, app, 'POST', `/${APP_ID}`, {
      body: Buffer.from('{"type":1}'),
    });

    expect(res.status).to.equal(401);
  });

  it(`should refuse an application no user has connected ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(router, app, 'POST', '/9999999999999999999', signed({ type: 1 }));

    expect(res.status).to.equal(401);
  });

  it(`should refuse a body that arrived parsed rather than raw ${TestTypes.ORCHESTRATION}`, async () => {
    const request = signed({ type: 1 });

    const res = await callRouter(router, app, 'POST', `/${APP_ID}`, {
      ...request,
      body: { type: 1 },
    });

    expect(res.status).to.equal(401);
  });

  it(`should be 404 while Discord is off ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await callRouter(
      router,
      { discord: null },
      'POST',
      `/${APP_ID}`,
      signed({ type: 1 }),
    );

    expect(res.status).to.equal(404);
  });
});
