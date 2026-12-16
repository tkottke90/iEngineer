import { describe, expect, it } from 'vitest';
import { freeCopySlug, sizeLabel, SLUG_RE, slugFromName, updatedLabel } from './overlays.utils';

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

  it.each(['', '-board', 'Board', 'a_b', 'a b', 'a'.repeat(64), '_preview'])('refuses %j', (slug) => {
    expect(SLUG_RE.test(slug)).toBe(false);
  });
});

describe('freeCopySlug', () => {
  it('adds -copy when that is free', () => {
    expect(freeCopySlug('board', new Set(['board']))).toBe('board-copy');
  });

  it('counts up when -copy is taken', () => {
    expect(freeCopySlug('board', new Set(['board', 'board-copy', 'board-copy-2']))).toBe('board-copy-3');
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
