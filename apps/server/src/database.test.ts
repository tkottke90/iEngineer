import { expect } from 'chai';
import { TestTypes } from '../test/helpers/test-types.js';
import { connectionUrl } from './database.js';

const CONFIG = {
  url: 'postgres://db.homelab.lan:5432',
  name: 'iracing_engineer',
  username: 'engineer',
  password: 'secret',
};

describe('connectionUrl', () => {
  it(`should add the credentials and database name to the server url ${TestTypes.UNIT}`, () => {
    expect(connectionUrl(CONFIG)).to.equal(
      'postgres://engineer:secret@db.homelab.lan:5432/iracing_engineer',
    );
  });

  it(`should percent-encode reserved characters in the password ${TestTypes.UNIT}`, () => {
    expect(connectionUrl({ ...CONFIG, password: 'p@ss:w/rd#1' })).to.equal(
      'postgres://engineer:p%40ss%3Aw%2Frd%231@db.homelab.lan:5432/iracing_engineer',
    );
  });

  it(`should percent-encode reserved characters in the username ${TestTypes.UNIT}`, () => {
    expect(connectionUrl({ ...CONFIG, username: 'svc@homelab' })).to.equal(
      'postgres://svc%40homelab:secret@db.homelab.lan:5432/iracing_engineer',
    );
  });

  it(`should replace credentials already in the server url ${TestTypes.UNIT}`, () => {
    expect(connectionUrl({ ...CONFIG, url: 'postgres://old:old@db.homelab.lan:5432' })).to.equal(
      'postgres://engineer:secret@db.homelab.lan:5432/iracing_engineer',
    );
  });

  it(`should replace a database name already in the server url ${TestTypes.UNIT}`, () => {
    expect(connectionUrl({ ...CONFIG, url: 'postgres://db.homelab.lan:5432/postgres' })).to.equal(
      'postgres://engineer:secret@db.homelab.lan:5432/iracing_engineer',
    );
  });

  it(`should keep query parameters on the server url ${TestTypes.UNIT}`, () => {
    expect(
      connectionUrl({ ...CONFIG, url: 'postgres://db.homelab.lan:5432?sslmode=require' }),
    ).to.equal('postgres://engineer:secret@db.homelab.lan:5432/iracing_engineer?sslmode=require');
  });

  it(`should leave out the port when the server url has none ${TestTypes.UNIT}`, () => {
    expect(connectionUrl({ ...CONFIG, url: 'postgres://localhost' })).to.equal(
      'postgres://engineer:secret@localhost/iracing_engineer',
    );
  });

  it(`should throw when the server url is not a url ${TestTypes.UNIT}`, () => {
    expect(() => connectionUrl({ ...CONFIG, url: 'db.homelab.lan' })).to.throw(TypeError);
  });
});
