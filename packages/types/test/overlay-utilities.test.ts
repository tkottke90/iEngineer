import { expect } from 'chai';
import { OVERLAY_UTILITIES, UTILITY_GROUPS } from '../src/overlay-utilities.js';

describe('OVERLAY_UTILITIES', () => {
  it('names each entry once within its group', () => {
    const keys = OVERLAY_UTILITIES.map((u) => `${u.group}/${u.name}`);
    expect(new Set(keys).size).to.equal(keys.length);
  });

  it('puts every entry in a labelled group', () => {
    const groups = UTILITY_GROUPS.map((g) => g.id);
    const unknown = OVERLAY_UTILITIES.filter((u) => !groups.includes(u.group)).map((u) => u.name);
    expect(unknown).to.deep.equal([]);
  });

  it('gives every group at least one entry', () => {
    const empty = UTILITY_GROUPS.filter(
      (g) => !OVERLAY_UTILITIES.some((u) => u.group === g.id),
    ).map((g) => g.id);
    expect(empty).to.deep.equal([]);
  });

  it('closes every placeholder it opens', () => {
    const unbalanced = OVERLAY_UTILITIES.flatMap((u) => [u.inTag ?? '', u.outside]).filter(
      (t) => (t.match(/\[\[/g) ?? []).length !== (t.match(/\]\]/g) ?? []).length,
    );
    expect(unbalanced).to.deep.equal([]);
  });

  it('offers no in-tag template for tags, which only go outside', () => {
    const inTag = OVERLAY_UTILITIES.filter((u) => u.group === 'tags' && u.inTag !== null).map(
      (u) => u.name,
    );
    expect(inTag).to.deep.equal([]);
  });

  it('carries a check on every app filter and on nothing else', () => {
    const wrong = OVERLAY_UTILITIES.filter(
      (u) => (u.group === 'app-filters') !== (u.check !== undefined),
    ).map((u) => u.name);
    expect(wrong).to.deep.equal([]);
  });

  it('inserts a filter after a pipe inside a tag', () => {
    const round = OVERLAY_UTILITIES.find((u) => u.name === 'round');
    expect(round?.inTag).to.equal(' | round([[2]])');
    expect(round?.outside).to.equal('{{ [[value]] | round(2) }}');
  });
});
