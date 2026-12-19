import { expect } from 'chai';
import {
  AGGREGATION_DOCS,
  AXIS_DOCS,
  DIMENSION_DOCS,
  EXPLORE_SOURCE_DOCS,
  MARKER_DOCS,
  MARKER_KINDS,
} from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { SOURCES, SOURCE_NAMES } from './metrics-whitelist.utils.js';
import { DIMENSIONS, EXPLORE_SOURCES, aggregationsFor } from './explore-whitelist.utils.js';

// The Data Reference (Docs/Specs/data-reference.md) describes what the whitelist offers: no more, no less. A new
// source, field, dimension, axis or aggregation fails here until packages/types/src/explore-fields.ts describes it.
describe('the explore field catalogue', () => {
  it(`should describe exactly the whitelist's sources ${TestTypes.UNIT}`, () => {
    expect(EXPLORE_SOURCE_DOCS.map((s) => s.name)).to.have.members(SOURCE_NAMES);
  });

  for (const name of SOURCE_NAMES) {
    it(`should describe exactly the fields of ${name}, with the whitelist's car data ${TestTypes.UNIT}`, () => {
      const doc = EXPLORE_SOURCE_DOCS.find((s) => s.name === name)!;
      const fields = SOURCES[name].fields;
      expect(doc.fields.map((f) => f.name)).to.have.members(Object.keys(fields));
      for (const f of doc.fields) {
        const spec = fields[f.name];
        expect(f.carData, `${name}.${f.name}`).to.equal('carData' in spec && spec.carData === true);
      }
    });
  }

  it(`should describe exactly the dimensions the explorer offers ${TestTypes.UNIT}`, () => {
    expect(DIMENSION_DOCS.map((d) => d.name)).to.have.members([...DIMENSIONS]);
  });

  it(`should describe every axis a source offers ${TestTypes.UNIT}`, () => {
    const axes = new Set(Object.values(EXPLORE_SOURCES).flatMap((s) => s.axes));
    expect(AXIS_DOCS.map((a) => a.name)).to.include.members([...axes]);
  });

  it(`should describe every aggregation a field offers ${TestTypes.UNIT}`, () => {
    const offered = new Set(
      SOURCE_NAMES.flatMap((s) =>
        Object.keys(SOURCES[s].fields).flatMap((f) => aggregationsFor(s, f)),
      ),
    );
    expect(AGGREGATION_DOCS.map((a) => a.name)).to.include.members([...offered]);
  });

  it(`should describe every marker kind ${TestTypes.UNIT}`, () => {
    expect(MARKER_DOCS.map((m) => m.name)).to.have.members([...MARKER_KINDS]);
  });
});
