import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect } from 'chai';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { loadDriverTagSeed, loadOverlayAssets } from './static-assets.js';

describe('loadOverlayAssets', () => {
  it(`should load the runtime, the filters and both vendored libraries ${TestTypes.UNIT}`, () => {
    const assets = loadOverlayAssets();

    for (const key of ['runtimeJs', 'filtersJs', 'nunjucksSlim', 'idiomorphEsm'] as const) {
      expect(assets[key], key).to.be.a('string').that.is.not.empty;
    }
  });

  it(`should serve the same filters file the renderer imports ${TestTypes.UNIT}`, () => {
    const onDisk = readFileSync(path.join(import.meta.dirname, 'browser', 'filters.js'), 'utf8');

    expect(loadOverlayAssets().filtersJs).to.equal(onDisk);
  });

  it(`should load the idiomorph ES module build ${TestTypes.UNIT}`, () => {
    expect(loadOverlayAssets().idiomorphEsm).to.match(/export\s/);
  });
});

describe('loadDriverTagSeed', () => {
  it(`should load the driver-tag template ${TestTypes.UNIT}`, () => {
    expect(loadDriverTagSeed()).to.include('{{');
  });
});
