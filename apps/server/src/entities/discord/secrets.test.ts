import { expect } from 'chai';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { decryptToken, encryptToken } from './secrets.js';

const KEY = Buffer.alloc(32, 1);
const TOKEN = 'MTIzNDU2Nzg5MDEyMzQ1Njc4.Gabcde.secret-part-of-the-token';

describe('Discord token encryption', () => {
  it(`should give the token back with the same key ${TestTypes.UNIT}`, () => {
    expect(decryptToken(KEY, encryptToken(KEY, TOKEN))).to.equal(TOKEN);
  });

  it(`should store the token as v1 and four base64url parts, never in clear ${TestTypes.UNIT}`, () => {
    const stored = encryptToken(KEY, TOKEN);

    expect(stored).to.match(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(stored).not.to.include('secret-part');
  });

  it(`should seal the same token differently each time ${TestTypes.UNIT}`, () => {
    expect(encryptToken(KEY, TOKEN)).not.to.equal(encryptToken(KEY, TOKEN));
  });

  it(`should refuse another key, without the token in the error ${TestTypes.UNIT}`, () => {
    const stored = encryptToken(KEY, TOKEN);

    expect(() => decryptToken(Buffer.alloc(32, 2), stored))
      .to.throw('discord.secretKey')
      .with.property('message')
      .that.does.not.include(TOKEN);
  });

  it(`should refuse a value that was tampered with ${TestTypes.UNIT}`, () => {
    const [version, iv, tag, ciphertext] = encryptToken(KEY, TOKEN).split('.');
    const flipped = Buffer.from(ciphertext!, 'base64url');
    flipped[0] = flipped[0]! ^ 1;

    expect(() =>
      decryptToken(KEY, [version, iv, tag, flipped.toString('base64url')].join('.')),
    ).to.throw('cannot be decrypted');
  });

  it(`should refuse a value in another format ${TestTypes.UNIT}`, () => {
    expect(() => decryptToken(KEY, 'v2.a.b.c')).to.throw('not in a format');
    expect(() => decryptToken(KEY, TOKEN)).to.throw('not in a format');
  });
});
