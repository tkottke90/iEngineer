import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_QUERY } from '@/routes/data-explorer/explore-query.utils';
import { CATALOGUE } from '@/testing/explore';
import { fetchCatalogue, listSessions, runExplore, listSessionCars } from './explore.service';

const fetcher = (body: unknown) =>
  vi.fn().mockResolvedValue(body) as unknown as <T>(path: string) => Promise<T>;

describe('fetchCatalogue', () => {
  it('reads the catalogue', async () => {
    const f = fetcher(CATALOGUE);
    expect(await fetchCatalogue(f)).toEqual(CATALOGUE);
    expect(f).toHaveBeenCalledWith('/api/v1/explore/catalogue');
  });

  it('refuses a malformed catalogue', async () => {
    await expect(fetchCatalogue(fetcher({ sources: 'x' }))).rejects.toThrow('malformed');
  });
});

describe('listSessions', () => {
  it("reads the caller's sessions", async () => {
    const f = fetcher({
      live: null,
      sessions: [
        {
          sessionKey: '902:0',
          trackName: 'Spa',
          sessionType: 'Race',
          startedAt: '2026-12-17T20:00:00Z',
          endedAt: null,
        },
      ],
    });
    expect(await listSessions(f)).toEqual([
      {
        sessionKey: '902:0',
        trackName: 'Spa',
        sessionType: 'Race',
        startedAt: '2026-12-17T20:00:00Z',
      },
    ]);
    expect(f).toHaveBeenCalledWith('/api/v1/metrics/sessions?limit=30');
  });

  it('skips a malformed session and reads a missing track as null', async () => {
    const sessions = await listSessions(
      fetcher({
        sessions: [{ sessionKey: 7 }, { sessionKey: 'k', startedAt: '2026-12-17T20:00:00Z' }],
      }),
    );
    expect(sessions).toEqual([
      { sessionKey: 'k', trackName: null, startedAt: '2026-12-17T20:00:00Z' },
    ]);
  });

  it('gives no sessions for a malformed answer', async () => {
    expect(await listSessions(fetcher(null))).toEqual([]);
  });
});

describe('listSessionCars', () => {
  it("reads a session's cars from its targets", async () => {
    const f = fetcher({
      cars: [{ carIdx: 3, carNumber: '23', teamName: 'Apex', carClassId: 1, carClassName: 'GT3' }],
      drivers: [],
    });
    expect(await listSessionCars('902:0', f)).toEqual([
      { carIdx: 3, carNumber: '23', teamName: 'Apex', carClassName: 'GT3' },
    ]);
    expect(f).toHaveBeenCalledWith('/api/v1/metrics/sessions/902%3A0/targets');
  });

  it('skips a car without an index and reads missing names as null', async () => {
    expect(
      await listSessionCars('k', fetcher({ cars: [{ carNumber: '1' }, { carIdx: 4 }] })),
    ).toEqual([{ carIdx: 4, carNumber: null, teamName: null, carClassName: null }]);
  });

  it('reads a malformed answer as no cars', async () => {
    expect(await listSessionCars('k', fetcher(null))).toEqual([]);
  });
});

describe('runExplore', () => {
  it('posts the query in a body of its own', async () => {
    const send = vi.fn().mockResolvedValue({ shape: 'value' });
    await runExplore(DEFAULT_QUERY, send as never);
    expect(send).toHaveBeenCalledWith('POST', '/api/v1/explore', { query: DEFAULT_QUERY });
  });
});
