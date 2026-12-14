import { render } from 'preact';
import { afterEach, describe, expect, it } from 'vitest';
import { sections } from '@/sections';
import { Launcher } from './launcher';

describe('Launcher', () => {
  const host = document.createElement('div');

  afterEach(() => render(null, host));

  it('links every section with its icon', () => {
    render(<Launcher />, host);
    const links = [...host.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(sections.map((s) => s.path));
    // An icon renders empty when it binds to a second copy of Preact (vite.config.ts `dedupe`).
    for (const link of links) expect(link.querySelector('svg')).not.toBeNull();
  });
});
