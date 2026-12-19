import { DEFAULT_PREFERENCES } from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import { User } from './user.model';

function user(displayName: string, sub = 'sub-1', email: string | null = null) {
  return new User({ sub, displayName, email });
}

describe('User', () => {
  it('shortens a full name to first initial and last name', () => {
    expect(user('Thomas Kottke').shortName).toBe('T. Kottke');
    expect(user('mary ann Smith').shortName).toBe('M. Smith');
    expect(user('  Thomas   Kottke ').shortName).toBe('T. Kottke');
  });

  it('shows a single name or username as it is', () => {
    expect(user('tkottke').shortName).toBe('tkottke');
    expect(user('').shortName).toBe('');
  });

  it('puts the first letter on the avatar', () => {
    expect(user('thomas Kottke').initial).toBe('T');
    expect(user('', 'sub', 'racer@example.com').initial).toBe('R');
    expect(user('').initial).toBe('?');
  });

  it('gives the same user the same tile', () => {
    expect(user('A', 'abc').tile).toBe(user('B', 'abc').tile);
    const tiles = new Set(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((sub) => user('X', sub).tile),
    );
    expect(tiles.size).toBeGreaterThan(1);
  });

  it('reads the iRacing ID, null when not configured', () => {
    expect(
      new User({ sub: 's', displayName: 'T', email: null, iracingId: '123456' }).iracingId,
    ).toBe('123456');
    expect(
      new User({ sub: 's', displayName: 'T', email: null, iracingId: null }).iracingId,
    ).toBeNull();
    expect(
      new User({ sub: 's', displayName: 'T', email: null, iracingId: ' ' }).iracingId,
    ).toBeNull();
    expect(user('T').iracingId).toBeNull();
  });

  it('reads the id and the groups', () => {
    const read = User.from({ id: 7, sub: 's', displayName: 'T', email: null, groups: ['crew'] });
    expect([read.id, read.groups]).toEqual([7, ['crew']]);
  });

  it('has no id and no groups when the server sends none', () => {
    expect([user('T').id, user('T').groups]).toEqual([null, []]);
  });

  it('refuses groups that are not strings', () => {
    expect(() => User.from({ sub: 's', displayName: 'T', email: null, groups: [1] })).toThrow();
  });

  it('validates the /auth/me body', () => {
    const body = {
      id: 1,
      sub: 's',
      displayName: 'Thomas Kottke',
      email: 't@example.com',
      roles: [],
    };
    expect(User.from(body).shortName).toBe('T. Kottke');
    expect(() => User.from({ sub: 's' })).toThrow();
    expect(() => User.from(null)).toThrow();
    expect(() => User.from({ ...body, iracingId: 123456 })).toThrow();
  });
});

describe('User iRacing account', () => {
  const body = { id: 1, sub: 's', displayName: 'Thomas Kottke', email: null };

  it('reads the iRacing name and a pending account', () => {
    const pending = { id: '2000', name: 'John Smith', reason: 'taken' as const };
    const u = User.from({
      ...body,
      iracingId: '1000',
      iracingName: 'Jane Doe',
      iracingPending: pending,
    });
    expect(u.iracingName).toBe('Jane Doe');
    expect(u.iracingPending).toEqual(pending);
  });

  it('has no iRacing name or pending account when the server sends none', () => {
    const u = User.from(body);
    expect(u.iracingName).toBeNull();
    expect(u.iracingPending).toBeNull();
  });

  it('refuses a pending account with an unknown reason', () => {
    expect(() =>
      User.from({ ...body, iracingPending: { id: '2000', name: null, reason: 'other' } }),
    ).toThrow();
  });

  it('refuses a pending account without an id', () => {
    expect(() => User.from({ ...body, iracingPending: { name: null, reason: 'taken' } })).toThrow();
  });
});

describe('User account fields', () => {
  const body = { id: 1, sub: 's', displayName: 'Speedy J', email: null };

  it('reads the sign-in name beside the chosen one', () => {
    expect(User.from({ ...body, signInName: 'Jane Doe' }).signInName).toBe('Jane Doe');
  });

  it('takes the display name as the sign-in name when the server sends none', () => {
    expect(User.from(body).signInName).toBe('Speedy J');
  });

  it('refuses a sign-in name that is not text', () => {
    expect(() => User.from({ ...body, signInName: 7 })).toThrow();
  });

  it('reads the preferences against the defaults', () => {
    expect(
      User.from({ ...body, preferences: { streaming: { enabled: false } } }).preferences,
    ).toEqual({
      streaming: { enabled: false, url: null },
      driving: DEFAULT_PREFERENCES.driving,
    });
  });

  it('gives every default when the server sends no preferences', () => {
    expect(User.from(body).preferences).toEqual(DEFAULT_PREFERENCES);
  });
});
