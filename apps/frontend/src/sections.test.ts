import { DEFAULT_PREFERENCES } from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import { sections, visibleSections } from './sections';

describe('visibleSections', () => {
  it('shows every section without preferences', () => {
    expect(visibleSections(null)).toEqual(sections);
  });

  it('shows every section with streaming on', () => {
    expect(visibleSections(DEFAULT_PREFERENCES)).toEqual(sections);
  });

  it('leaves out Stream Control with streaming off', () => {
    expect(
      visibleSections({ ...DEFAULT_PREFERENCES, streaming: { enabled: false, url: null } }).map(
        (s) => s.path,
      ),
    ).toEqual(['/race-control', '/data-explorer', '/schedule']);
  });
});
