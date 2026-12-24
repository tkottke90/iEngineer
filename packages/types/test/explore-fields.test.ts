import { expect } from 'chai';
import {
  AXIS_DOCS,
  CONCEPTS,
  EXPLORE_SOURCE_DOCS,
  MARKER_DOCS,
  MARKER_KINDS,
  OVERLAY_FIELDS,
  conceptAnchor,
  fieldAnchor,
  fieldDoc,
  overlayFieldGroups,
  sourceDoc,
  unitFor,
} from '../src/index.js';

describe('explore field docs', () => {
  it('finds a source and a field, and nothing for an unknown name', () => {
    expect(sourceDoc('laps')?.label).to.equal('Laps');
    expect(fieldDoc('car_samples', 'gap_ahead')?.unit).to.equal('s');
    expect(sourceDoc('nope')).to.equal(undefined);
    expect(fieldDoc('laps', 'nope')).to.equal(undefined);
  });

  it('gives the unit of a field, and none for one without', () => {
    expect(unitFor('laps', 'fuel_used')).to.equal('L');
    expect(unitFor('telemetry_samples', 'speed')).to.equal('m/s');
    expect(unitFor('telemetry_samples', 'throttle')).to.equal('');
    expect(unitFor('car_samples', 'position')).to.equal('');
    expect(unitFor('laps', 'nope')).to.equal('');
  });

  it('names the anchors the Reference page uses', () => {
    expect(fieldAnchor('car_samples', 'gap_ahead')).to.equal('field-car_samples-gap_ahead');
    expect(conceptAnchor('no-data')).to.equal('concept-no-data');
  });

  it('describes every field once per source', () => {
    for (const s of EXPLORE_SOURCE_DOCS) {
      const names = s.fields.map((f) => f.name);
      expect(new Set(names).size, s.name).to.equal(names.length);
    }
  });

  it('gives every concept its own id', () => {
    const ids = CONCEPTS.map((c) => c.id);
    expect(new Set(ids).size).to.equal(ids.length);
    expect(ids).to.include.members([
      'no-data',
      'stints',
      'valid-laps',
      'car-data',
      'picks',
      'lap-distance',
      'rolled-up',
      'live',
      'sessions',
    ]);
  });

  it('describes every axis and every marker kind', () => {
    expect(AXIS_DOCS.map((a) => a.name)).to.have.members([
      'lap',
      'stint',
      'lapInStint',
      'driverStint',
      'lapDistance',
    ]);
    expect(MARKER_DOCS.map((m) => m.name)).to.have.members([...MARKER_KINDS]);
  });

  it('groups every overlay field once, by its first path segment, in order', () => {
    const groups = overlayFieldGroups();
    expect(groups.flatMap((g) => g.fields)).to.have.length(OVERLAY_FIELDS.length);
    expect(groups.map((g) => g.name)).to.include('standings');
    expect(
      overlayFieldGroups([
        { path: 'a.x', type: 'number', nullable: false, description: '' },
        { path: 'b[].y', type: 'number', nullable: false, description: '' },
        { path: 'a.z', type: 'number', nullable: false, description: '' },
      ]).map((g) => [g.name, g.fields.length]),
    ).to.deep.equal([
      ['a', 2],
      ['b', 1],
    ]);
  });
});
