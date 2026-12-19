import { expect } from 'chai';
import {
  cleanHours,
  DEFAULT_PREFERENCES,
  isDefaultDriving,
  isStreamUrl,
  isTimeZone,
  resolvePreferences,
} from '../src/preferences.js';

const NO_DRIVING = DEFAULT_PREFERENCES.driving;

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
      driving: NO_DRIVING,
    });
  });

  it('fills a key the user left alone', () => {
    expect(resolvePreferences({ streaming: { enabled: false } })).to.deep.equal({
      streaming: { enabled: false, url: null },
      driving: NO_DRIVING,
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

  it('keeps saved driving preferences, cleaning the hours', () => {
    const { driving } = resolvePreferences({
      driving: { preferredHours: [20, 7, 7, 8], timeZone: 'Europe/London', targetStints: 4 },
    });
    expect(driving).to.deep.equal({
      preferredHours: [7, 8, 20],
      timeZone: 'Europe/London',
      targetStints: 4,
    });
  });

  it('gives each invalid driving key its default', () => {
    const { driving } = resolvePreferences({
      driving: { preferredHours: [24, -1, 1.5, 'x', 6], timeZone: 'Mars/Base', targetStints: 51 },
    });
    expect(driving).to.deep.equal({ preferredHours: [6], timeZone: null, targetStints: null });
    expect(resolvePreferences({ driving: { preferredHours: 'all' } }).driving).to.deep.equal(
      NO_DRIVING,
    );
  });
});

describe('driving preference helpers', () => {
  it('knows IANA zones', () => {
    expect(isTimeZone('America/New_York')).to.equal(true);
    expect(isTimeZone('UTC')).to.equal(true);
    expect(isTimeZone('Mars/Base')).to.equal(false);
    expect(isTimeZone('')).to.equal(false);
  });

  it('cleans hours to whole, unique, sorted values in 0–23', () => {
    expect(cleanHours([23, 0, 23, 12, 24, 3.5])).to.deep.equal([0, 12, 23]);
  });

  it('tells the default set apart', () => {
    expect(isDefaultDriving(NO_DRIVING)).to.equal(true);
    expect(isDefaultDriving({ ...NO_DRIVING, targetStints: 3 })).to.equal(false);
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
