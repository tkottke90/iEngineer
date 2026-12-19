import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import { MAX_MATCHES, ShareModel } from './share.model';

const ME = { id: 1, displayName: 'Me' };
const ANA = { id: 2, displayName: 'Ana' };
const BEN = { id: 3, displayName: 'Ben' };
const ANNIE = { id: 4, displayName: 'Annie' };

function model(
  over: {
    viewers?: { users: (typeof ANA)[]; groups: string[] };
    groups?: string[];
    users?: () => Promise<(typeof ANA)[]>;
    save?: (viewers: {
      userIds: number[];
      groups: string[];
    }) => Promise<{ ok: true; value: null } | { ok: false; message: string }>;
  } = {},
) {
  const save = vi.fn(over.save ?? (() => Promise.resolve({ ok: true as const, value: null })));
  const share = new ShareModel(
    () => Promise.resolve(over.viewers ?? { users: [], groups: [] }),
    save,
    { id: ME.id, groups: over.groups ?? ['crew', 'pit'] },
    over.users ?? (() => Promise.resolve([ME, ANA, BEN, ANNIE])),
  );
  return { share, save };
}

describe('ShareModel', () => {
  it('starts loading', () => {
    expect(model().share.status.value).toBe('loading');
  });

  it('picks the current viewers once loaded', async () => {
    const { share } = model({ viewers: { users: [ANA], groups: ['crew'] } });
    await share.load();
    expect(share.status.value).toBe('ready');
    expect(share.picked.value).toEqual([ANA]);
    expect(share.groups.value).toEqual(['crew']);
  });

  it('says why when the users cannot be read', async () => {
    const { share } = model({ users: () => Promise.reject(new TypeError('Failed to fetch')) });
    await share.load();
    expect(share.status.value).toBe('error');
    expect(share.error.value).toBe("Couldn't reach the server");
  });

  it('offers no matches until something is typed', async () => {
    const { share } = model();
    await share.load();
    expect(share.matches.value).toEqual([]);
  });

  it('matches names containing the text, ignoring case, never the owner', async () => {
    const { share } = model();
    await share.load();
    share.query.value = 'AN';
    expect(share.matches.value).toEqual([ANA, ANNIE]);
    share.query.value = 'me';
    expect(share.matches.value).toEqual([]);
  });

  it('leaves picked users out of the matches', async () => {
    const { share } = model({ viewers: { users: [ANA], groups: [] } });
    await share.load();
    share.query.value = 'an';
    expect(share.matches.value).toEqual([ANNIE]);
  });

  it(`offers at most ${MAX_MATCHES} matches`, async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: 10 + i, displayName: `Racer ${i}` }));
    const { share } = model({ users: () => Promise.resolve(many) });
    await share.load();
    share.query.value = 'racer';
    expect(share.matches.value).toHaveLength(MAX_MATCHES);
  });

  it('adds a user once and clears the search', async () => {
    const { share } = model();
    await share.load();
    share.query.value = 'be';
    share.add(BEN);
    share.add(BEN);
    expect(share.picked.value).toEqual([BEN]);
    expect(share.query.value).toBe('');
  });

  it('removes a picked user', async () => {
    const { share } = model({ viewers: { users: [ANA, BEN], groups: [] } });
    await share.load();
    share.remove(ANA.id);
    expect(share.picked.value).toEqual([BEN]);
  });

  it('toggles a group on and off', async () => {
    const { share } = model();
    await share.load();
    share.toggleGroup('pit');
    expect(share.groups.value).toEqual(['pit']);
    share.toggleGroup('pit');
    expect(share.groups.value).toEqual([]);
  });

  it("offers the owner's groups, then shared groups the owner has left", async () => {
    const { share } = model({ viewers: { users: [], groups: ['alumni', 'crew'] } });
    await share.load();
    expect(share.groupOptions.value).toEqual([
      { name: 'crew', mine: true },
      { name: 'pit', mine: true },
      { name: 'alumni', mine: false },
    ]);
  });

  it('is unchanged until a viewer is added or removed', async () => {
    const { share } = model({ viewers: { users: [ANA], groups: ['crew'] } });
    await share.load();
    expect(share.changed.value).toBe(false);
    share.add(BEN);
    expect(share.changed.value).toBe(true);
    share.remove(BEN.id);
    expect(share.changed.value).toBe(false);
  });

  it('saves the picked users by id and the ticked groups', async () => {
    const { share, save } = model({ viewers: { users: [ANA], groups: [] } });
    await share.load();
    share.add(BEN);
    share.toggleGroup('crew');
    await share.submit();
    expect(save).toHaveBeenCalledWith({ userIds: [ANA.id, BEN.id], groups: ['crew'] });
  });

  it('keeps the error when saving fails', async () => {
    const { share } = model({
      save: () => Promise.resolve({ ok: false, message: 'You are not in group "x"' }),
    });
    await share.load();
    const outcome = await share.submit();
    expect(outcome.ok).toBe(false);
    expect(share.error.value).toBe('You are not in group "x"');
  });

  it("reads a server error in the user's words while loading", async () => {
    const { share } = model({
      users: () => Promise.reject(new ApiError(503, 'x', 'unavailable', 'Database down')),
    });
    await share.load();
    expect(share.error.value).toBe('Database down');
  });
});
