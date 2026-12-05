import { describe, it, afterEach } from 'mocha';
import { expect } from 'chai';
import { Hono } from 'hono';
import {
  EDITOR_COOKIE,
  editorSecret,
  secretsMatch,
  signEditorCookie,
  verifyEditorCookie,
} from '../../../src/auth/secret.js';
import { isEditorRequest } from '../../../src/auth/editor-request.js';
import { safeNext } from '../../../src/auth/next-path.js';

describe('editor secret', () => {
  const saved = process.env.HUB_SECRET;
  afterEach(() => {
    if (saved === undefined) delete process.env.HUB_SECRET;
    else process.env.HUB_SECRET = saved;
  });

  it('is disabled when unset, empty or the change-me placeholder', () => {
    expect(editorSecret({})).to.equal(null);
    expect(editorSecret({ HUB_SECRET: '  ' })).to.equal(null);
    expect(editorSecret({ HUB_SECRET: 'change-me' })).to.equal(null);
    expect(editorSecret({ HUB_SECRET: 's3cret' })).to.equal('s3cret');
  });

  it('compares secrets in constant time', () => {
    expect(secretsMatch('abc', 'abc')).to.equal(true);
    expect(secretsMatch('abc', 'abcd')).to.equal(false);
    expect(secretsMatch('', 'x')).to.equal(false);
  });

  it('signs and verifies cookies; rejects expired, tampered or foreign ones', () => {
    const v = signEditorCookie('s3cret', 1_000, 60);
    expect(verifyEditorCookie('s3cret', v, 1_000)).to.equal(true);
    expect(verifyEditorCookie('s3cret', v, 1_000 + 61_000), 'expired').to.equal(false);
    expect(verifyEditorCookie('other', v, 1_000), 'secret changed').to.equal(false);
    const [exp, sig] = v.split('.');
    expect(
      verifyEditorCookie('s3cret', `${Number(exp) + 1}.${sig}`, 1_000),
      'extended expiry',
    ).to.equal(false);
    expect(verifyEditorCookie('s3cret', 'garbage', 1_000)).to.equal(false);
    expect(verifyEditorCookie(null, v, 1_000), 'editing disabled').to.equal(false);
  });

  it('recognises an editor request by its cookie', async () => {
    process.env.HUB_SECRET = 's3cret';
    const app = new Hono().get('/', (c) => c.text(String(isEditorRequest(c))));
    expect(await (await app.request('/')).text()).to.equal('false');
    const cookie = `${EDITOR_COOKIE}=${signEditorCookie('s3cret')}`;
    expect(await (await app.request('/', { headers: { cookie } })).text()).to.equal('true');
    process.env.HUB_SECRET = 'rotated';
    expect(await (await app.request('/', { headers: { cookie } })).text()).to.equal('false');
  });

  it('only follows same-site relative next paths', () => {
    expect(safeNext('/overlays/driver-tag')).to.equal('/overlays/driver-tag');
    for (const bad of ['//evil.example', 'https://evil.example', '/\\evil', '', null, 42]) {
      expect(safeNext(bad), String(bad)).to.equal('/overlays');
    }
  });
});
