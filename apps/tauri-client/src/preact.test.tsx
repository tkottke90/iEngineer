import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import * as preact from 'preact';

// A second Preact copy (the root has Preact 10 for the hub) breaks hooks in components that
// packages/ui renders. Both must resolve to this app's Preact 11.
describe('preact resolution', () => {
  it('uses Preact 11 for the app and for packages/ui', () => {
    const require = createRequire(import.meta.url);
    const own = require('preact/package.json').version as string;
    expect(own.split('.')[0]).toBe('11');
    expect(typeof preact.h).toBe('function');
    const ui = createRequire(require.resolve('@iracing-engineer/ui/package.json'));
    expect((ui('preact/package.json').version as string).split('.')[0]).toBe('11');
  });
});
