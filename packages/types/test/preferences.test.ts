import { expect } from 'chai';
import { DEFAULT_PREFERENCES, isStreamUrl, resolvePreferences } from '../src/preferences.js';

describe('resolvePreferences', () => {
  it('gives the defaults for nothing stored', () => {
    expect(resolvePreferences({})).to.deep.equal(DEFAULT_PREFERENCES);
    expect(resolvePreferences(null)).to.deep.equal(DEFAULT_PREFERENCES);
    expect(resolvePreferences('x')).to.deep.equal(DEFAULT_PREFERENCES);
  });

  it('keeps the keys a user changed', () => {
    expect(
      resolvePreferences({ streaming: { enabled: false, url: 'https://s.lan/live.m3u8' } }),
    ).to.deep.equal({
      streaming: { enabled: false, url: 'https://s.lan/live.m3u8' },
    });
  });

  it('fills a key the user left alone', () => {
    expect(resolvePreferences({ streaming: { enabled: false } })).to.deep.equal({
      streaming: { enabled: false, url: null },
    });
  });

  it('drops unknown keys', () => {
    expect(
      resolvePreferences({ streaming: { enabled: true, colour: 'red' }, other: 1 }),
    ).to.deep.equal(DEFAULT_PREFERENCES);
  });

  it('gives an invalid value its default', () => {
    expect(
      resolvePreferences({ streaming: { enabled: 'no', url: 'javascript:alert(1)' } }),
    ).to.deep.equal(DEFAULT_PREFERENCES);
    expect(resolvePreferences({ streaming: [] })).to.deep.equal(DEFAULT_PREFERENCES);
  });
});

describe('isStreamUrl', () => {
  it('takes http and https', () => {
    expect(isStreamUrl('http://192.168.1.20/live.m3u8')).to.equal(true);
    expect(isStreamUrl(' https://s.lan/live.m3u8 ')).to.equal(true);
  });

  it('refuses other schemes and text', () => {
    expect(isStreamUrl('ftp://s.lan/x')).to.equal(false);
    expect(isStreamUrl('javascript:alert(1)')).to.equal(false);
    expect(isStreamUrl('not a url')).to.equal(false);
  });

  it('refuses a URL over 2,048 characters', () => {
    expect(isStreamUrl(`https://s.lan/${'a'.repeat(2040)}`)).to.equal(false);
  });
});
