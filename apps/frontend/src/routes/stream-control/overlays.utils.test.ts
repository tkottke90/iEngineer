import { describe, expect, it } from 'vitest';
import {
  filePathProblem,
  freeCopySlug,
  isPicture,
  isTextKind,
  maskedOverlayUrl,
  sizeLabel,
  sizeText,
  SLUG_RE,
  slugFromName,
  starterContent,
  STYLE_KINDS,
  updatedLabel,
} from './overlays.utils';

describe('slugFromName', () => {
  it.each([
    ['Standings Tower', 'standings-tower'],
    ['  Lower   third ', 'lower-third'],
    ['Fuel & pit / plan!', 'fuel-pit-plan'],
    ['Café Zürich', 'cafe-zurich'],
    ['--Lead--', 'lead'],
    ['GT3 2024', 'gt3-2024'],
    ['!!!', ''],
  ])('makes %j into %j', (name, slug) => {
    expect(slugFromName(name)).toBe(slug);
  });

  it('keeps a slug to 63 characters with no dash at the end', () => {
    const slug = slugFromName(`${'a'.repeat(62)} b`);
    expect(slug).toBe('a'.repeat(62));
    expect(SLUG_RE.test(slug)).toBe(true);
  });
});

describe('SLUG_RE', () => {
  it.each(['board', 'gt3-2024', '0', 'a'.repeat(63)])('accepts %s', (slug) => {
    expect(SLUG_RE.test(slug)).toBe(true);
  });

  it.each(['', '-board', 'Board', 'a_b', 'a b', 'a'.repeat(64), '_preview'])(
    'refuses %j',
    (slug) => {
      expect(SLUG_RE.test(slug)).toBe(false);
    },
  );
});

describe('freeCopySlug', () => {
  it('adds -copy when that is free', () => {
    expect(freeCopySlug('board', new Set(['board']))).toBe('board-copy');
  });

  it('counts up when -copy is taken', () => {
    expect(freeCopySlug('board', new Set(['board', 'board-copy', 'board-copy-2']))).toBe(
      'board-copy-3',
    );
  });

  it('shortens a long slug so the copy stays within 63', () => {
    const copy = freeCopySlug('a'.repeat(63), new Set());
    expect(copy).toBe(`${'a'.repeat(58)}-copy`);
    expect(SLUG_RE.test(copy)).toBe(true);
  });
});

describe('sizeLabel', () => {
  it('shows width × height', () => {
    expect(sizeLabel(400, 900)).toBe('400 × 900');
  });

  it('says any size when either is unset', () => {
    expect(sizeLabel(null, null)).toBe('Any size');
    expect(sizeLabel(400, null)).toBe('Any size');
  });
});

describe('updatedLabel', () => {
  const now = Date.UTC(2026, 11, 15, 12);
  it.each([
    [10 * 1000, 'just now'],
    [5 * 60 * 1000, '5 minutes ago'],
    [2 * 60 * 60 * 1000, '2 hours ago'],
    [26 * 60 * 60 * 1000, 'yesterday'],
    [3 * 24 * 60 * 60 * 1000, '3 days ago'],
    [14 * 24 * 60 * 60 * 1000, '2 weeks ago'],
    [400 * 24 * 60 * 60 * 1000, 'last year'],
  ])('words %i ms ago as %j', (ago, text) => {
    expect(updatedLabel(now - ago, now)).toBe(text);
  });
});

describe('filePathProblem', () => {
  it.each(['index.njk', 'partials/header.njk', 'img/logo-2.png', 'a.b.css'])(
    'accepts %s',
    (path) => {
      expect(filePathProblem(path)).toBeNull();
    },
  );

  it.each([
    ['', 'Give the file a path'],
    [
      '_hidden.css',
      'Use letters, digits, ".", "_" and "-"; a folder or file cannot start with "_" or "."',
    ],
    [
      '.env',
      'Use letters, digits, ".", "_" and "-"; a folder or file cannot start with "_" or "."',
    ],
    [
      'a/../b.css',
      'Use letters, digits, ".", "_" and "-"; a folder or file cannot start with "_" or "."',
    ],
    [
      'a b.css',
      'Use letters, digits, ".", "_" and "-"; a folder or file cannot start with "_" or "."',
    ],
  ])('refuses %j', (path, problem) => {
    expect(filePathProblem(path)).toBe(problem);
  });

  it('refuses a type the server does not take', () => {
    expect(filePathProblem('notes.md')).toMatch(/^The file type must be one of \.njk/);
  });

  it('refuses a binary type for a file written in the editor', () => {
    expect(filePathProblem('logo.png', true)).toMatch(
      /^The file type must be one of \.njk.*\.txt$/,
    );
  });
});

describe('isTextKind', () => {
  it.each([
    ['style.css', true],
    ['index.njk', true],
    ['logo.png', false],
    ['font.woff2', false],
  ])('%s → %s', (path, text) => {
    expect(isTextKind(path)).toBe(text);
  });
});

describe('starterContent', () => {
  it('starts a script with how to react to data', () => {
    expect(starterContent('script.js')).toContain('iengineer:update');
  });

  it('starts anything else empty', () => {
    expect(starterContent('header.njk')).toBe('');
  });
});

describe('sizeText', () => {
  it.each([
    [512, '512 B'],
    [2048, '2.0 KB'],
    [3 * 1024 * 1024, '3.0 MB'],
  ])('%i → %s', (bytes, text) => {
    expect(sizeText(bytes)).toBe(text);
  });
});

describe('maskedOverlayUrl', () => {
  it("is the overlay's OBS URL on this origin with the key masked", () => {
    expect(maskedOverlayUrl('0123456789abcdef/board')).toBe(
      `${location.origin}/o/0123456789abcdef/board/••••••/`,
    );
  });

  it('uses the given origin, such as the configured public address', () => {
    expect(maskedOverlayUrl('0123456789abcdef/board', 'https://x.example')).toBe(
      'https://x.example/o/0123456789abcdef/board/••••••/',
    );
  });
});

describe('style file kinds', () => {
  it('takes CSS and SVG as new text files', () => {
    expect(filePathProblem('fonts.css', true, STYLE_KINDS)).toBeNull();
    expect(filePathProblem('logo.svg', true, STYLE_KINDS)).toBeNull();
  });

  it('refuses a template or script, listing the style types', () => {
    expect(filePathProblem('row.njk', true, STYLE_KINDS)).toBe(
      'The file type must be one of .css, .svg',
    );
    expect(filePathProblem('app.js', false, STYLE_KINDS)).toBe(
      'The file type must be one of .css, .svg, .png, .jpg, .jpeg, .gif, .webp, .woff2',
    );
  });

  it('takes images and fonts as uploads', () => {
    expect(filePathProblem('bg.png', false, STYLE_KINDS)).toBeNull();
    expect(filePathProblem('font.woff2', false, STYLE_KINDS)).toBeNull();
  });
});

describe('isPicture', () => {
  it.each([
    ['logo.svg', true],
    ['bg.PNG', true],
    ['photo.jpeg', true],
    ['style.css', false],
    ['font.woff2', false],
  ])('%s → %s', (path, picture) => {
    expect(isPicture(path)).toBe(picture);
  });
});
