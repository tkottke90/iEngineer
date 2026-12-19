import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { mergePreferences, PreferencesPatchSchema } from './preferences.utils.js';

describe('mergePreferences', () => {
  it(`should add a key to nothing stored ${TestTypes.UNIT}`, () => {
    expect(mergePreferences({}, { streaming: { enabled: false } })).to.deep.equal({
      streaming: { enabled: false },
    });
  });

  it(`should keep the keys the patch leaves alone ${TestTypes.UNIT}`, () => {
    expect(
      mergePreferences(
        { streaming: { url: 'https://s.lan/a' } },
        { streaming: { enabled: false } },
      ),
    ).to.deep.equal({
      streaming: { url: 'https://s.lan/a', enabled: false },
    });
  });

  it(`should delete a key set to null, so its default applies ${TestTypes.UNIT}`, () => {
    expect(
      mergePreferences(
        { streaming: { url: 'https://s.lan/a', enabled: false } },
        { streaming: { url: null } },
      ),
    ).to.deep.equal({ streaming: { enabled: false } });
  });

  it(`should drop a group the patch empties ${TestTypes.UNIT}`, () => {
    expect(
      mergePreferences({ streaming: { enabled: false } }, { streaming: { enabled: null } }),
    ).to.deep.equal({});
  });

  it(`should start from nothing when the stored value is not an object ${TestTypes.UNIT}`, () => {
    expect(mergePreferences('broken', { streaming: { enabled: true } })).to.deep.equal({
      streaming: { enabled: true },
    });
  });

  it(`should leave the stored object unchanged ${TestTypes.UNIT}`, () => {
    const stored = { streaming: { enabled: true } };

    mergePreferences(stored, { streaming: { enabled: false } });

    expect(stored).to.deep.equal({ streaming: { enabled: true } });
  });
});

describe('PreferencesPatchSchema', () => {
  it(`should accept part of a group ${TestTypes.UNIT}`, () => {
    expect(PreferencesPatchSchema.parse({ streaming: { enabled: false } })).to.deep.equal({
      streaming: { enabled: false },
    });
  });

  it(`should accept the saved driving preferences, cleaning the hours ${TestTypes.UNIT}`, () => {
    expect(
      PreferencesPatchSchema.parse({
        driving: { preferredHours: [20, 7], timeZone: 'Europe/London', targetStints: 4 },
      }),
    ).to.deep.equal({
      driving: { preferredHours: [7, 20], timeZone: 'Europe/London', targetStints: 4 },
    });
    expect(PreferencesPatchSchema.parse({ driving: { targetStints: null } })).to.deep.equal({
      driving: { targetStints: null },
    });
  });

  it(`should refuse a bad driving preference ${TestTypes.UNIT}`, () => {
    for (const driving of [
      { preferredHours: [24] },
      { preferredHours: [7, 7] },
      { timeZone: 'Mars/Base' },
      { targetStints: 0 },
      { colour: 'red' },
    ]) {
      expect(
        PreferencesPatchSchema.safeParse({ driving }).success,
        JSON.stringify(driving),
      ).to.equal(false);
    }
  });

  it(`should accept an empty patch ${TestTypes.UNIT}`, () => {
    expect(PreferencesPatchSchema.parse({})).to.deep.equal({});
  });

  it(`should accept null to reset a key ${TestTypes.UNIT}`, () => {
    expect(PreferencesPatchSchema.parse({ streaming: { url: null } })).to.deep.equal({
      streaming: { url: null },
    });
  });

  it(`should trim a stream URL ${TestTypes.UNIT}`, () => {
    expect(
      PreferencesPatchSchema.parse({ streaming: { url: ' https://s.lan/a.m3u8 ' } }),
    ).to.deep.equal({
      streaming: { url: 'https://s.lan/a.m3u8' },
    });
  });

  it(`should refuse a stream URL that is not http or https ${TestTypes.UNIT}`, () => {
    expect(
      PreferencesPatchSchema.safeParse({ streaming: { url: 'javascript:alert(1)' } }).success,
    ).to.equal(false);
  });

  it(`should refuse a stream URL over 2,048 characters ${TestTypes.UNIT}`, () => {
    const url = `https://s.lan/${'a'.repeat(2040)}`;

    expect(PreferencesPatchSchema.safeParse({ streaming: { url } }).success).to.equal(false);
  });

  it(`should refuse an unknown group ${TestTypes.UNIT}`, () => {
    expect(PreferencesPatchSchema.safeParse({ theme: 'dark' }).success).to.equal(false);
  });

  it(`should refuse an unknown key in a group ${TestTypes.UNIT}`, () => {
    expect(PreferencesPatchSchema.safeParse({ streaming: { volume: 3 } }).success).to.equal(false);
  });

  it(`should refuse a value of the wrong type ${TestTypes.UNIT}`, () => {
    expect(PreferencesPatchSchema.safeParse({ streaming: { enabled: 'no' } }).success).to.equal(
      false,
    );
  });
});
