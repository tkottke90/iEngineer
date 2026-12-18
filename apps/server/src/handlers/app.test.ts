import { expect } from 'chai';
import type { RequestHandler } from 'express';
import { TestTypes } from '../../test/helpers/test-types.js';
import { callRouter, passUser, refuseUser } from '../../test/helpers/router-harness.js';
import { ApiConfig } from '../types/config.js';
import { createAppRouter } from './app.js';

/** An app whose config holds this `api` section. */
const appWith = (api: Record<string, unknown>) => ({
  config: {
    getSection: (_name: string, schema: typeof ApiConfig) =>
      schema.parse({ port: 3000, host: '0.0.0.0', ...api }),
  },
});

describe('app router', () => {
  const router = (requireUser: RequestHandler = passUser) =>
    createAppRouter({ requireUser }) as unknown as RequestHandler;

  it(`should answer the configured public URL ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await callRouter(
      router(),
      appWith({ publicUrl: 'https://iengineer.example.com/' }),
      'GET',
      '/',
    );

    expect(result).to.deep.equal({
      status: 200,
      body: { publicUrl: 'https://iengineer.example.com' },
    });
  });

  it(`should answer null without a public URL ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await callRouter(router(), appWith({}), 'GET', '/');

    expect(result).to.deep.equal({ status: 200, body: { publicUrl: null } });
  });

  it(`should answer 401 without a user ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await callRouter(router(refuseUser), appWith({}), 'GET', '/');

    expect(result.status).to.equal(401);
  });
});
