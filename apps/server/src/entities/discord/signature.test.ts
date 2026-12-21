import { expect } from 'chai';
import { testApplicationKeys } from '../../../test/helpers/discord.js';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { verifyInteraction } from './signature.js';

describe('verifyInteraction', () => {
  const app = testApplicationKeys();
  const body = Buffer.from('{"type":1}');

  it(`should accept Discord's signature over the timestamp and body ${TestTypes.UNIT}`, () => {
    const { signature, timestamp } = app.sign(body);

    expect(verifyInteraction(app.publicKeyHex, signature, timestamp, body)).to.equal(true);
  });

  it(`should refuse a body changed after signing ${TestTypes.UNIT}`, () => {
    const { signature, timestamp } = app.sign(body);

    expect(
      verifyInteraction(app.publicKeyHex, signature, timestamp, Buffer.from('{"type":2}')),
    ).to.equal(false);
  });

  it(`should refuse another timestamp ${TestTypes.UNIT}`, () => {
    const { signature } = app.sign(body);

    expect(verifyInteraction(app.publicKeyHex, signature, '1700000001', body)).to.equal(false);
  });

  it(`should refuse a signature by another application's key ${TestTypes.UNIT}`, () => {
    const { signature, timestamp } = testApplicationKeys().sign(body);

    expect(verifyInteraction(app.publicKeyHex, signature, timestamp, body)).to.equal(false);
  });

  it(`should refuse missing or malformed values without throwing ${TestTypes.UNIT}`, () => {
    const { signature, timestamp } = app.sign(body);

    expect(verifyInteraction(app.publicKeyHex, undefined, timestamp, body)).to.equal(false);
    expect(verifyInteraction(app.publicKeyHex, signature, undefined, body)).to.equal(false);
    expect(verifyInteraction(app.publicKeyHex, 'not-hex', timestamp, body)).to.equal(false);
    expect(verifyInteraction('zz', signature, timestamp, body)).to.equal(false);
    expect(verifyInteraction('abcd', signature, timestamp, body)).to.equal(false);
  });
});
