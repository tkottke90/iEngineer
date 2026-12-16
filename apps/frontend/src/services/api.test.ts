import { describe, expect, it, vi } from 'vitest';
import { apiFetch, ApiError, UnauthorizedError, type ApiDeps } from './api';

function deps(response: Response, search = '') {
  return {
    fetch: vi.fn<typeof fetch>().mockResolvedValue(response),
    search: () => search,
    toLogin: vi.fn<() => void>(),
  } satisfies ApiDeps;
}

describe('apiFetch', () => {
  it('returns the parsed body', async () => {
    const d = deps(Response.json({ ok: true }));
    await expect(apiFetch('/api/v1/x', {}, d)).resolves.toEqual({ ok: true });
    expect(d.fetch).toHaveBeenCalledWith(
      '/api/v1/x',
      expect.objectContaining({ credentials: 'same-origin', headers: { Accept: 'application/json' } }),
    );
  });

  it('sends the browser to sign in on a 401', async () => {
    const d = deps(new Response(null, { status: 401 }));
    await expect(apiFetch('/api/v1/x', {}, d)).rejects.toBeInstanceOf(UnauthorizedError);
    expect(d.toLogin).toHaveBeenCalledOnce();
  });

  it('does not redirect again after a failed sign-in', async () => {
    const d = deps(new Response(null, { status: 401 }), '?login=failed');
    await expect(apiFetch('/api/v1/x', {}, d)).rejects.toBeInstanceOf(UnauthorizedError);
    expect(d.toLogin).not.toHaveBeenCalled();
  });

  it('throws an ApiError with the status for other failures', async () => {
    const d = deps(new Response(null, { status: 503 }));
    const error = await apiFetch('/api/v1/x', {}, d).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).not.toBeInstanceOf(UnauthorizedError);
    expect((error as ApiError).status).toBe(503);
    expect(d.toLogin).not.toHaveBeenCalled();
  });

  it("carries the server's error code from details.code", async () => {
    const body = JSON.stringify({ message: 'x', details: { code: 'schema_outdated' } });
    const d = deps(new Response(body, { status: 503, headers: { 'Content-Type': 'application/json' } }));
    const error = await apiFetch('/api/v1/x', {}, d).catch((e: unknown) => e);
    expect((error as ApiError).code).toBe('schema_outdated');
  });

  it('has no code when the error body has no details', async () => {
    const d = deps(new Response(JSON.stringify({ message: 'Internal server error' }), { status: 500 }));
    const error = await apiFetch('/api/v1/x', {}, d).catch((e: unknown) => e);
    expect((error as ApiError).code).toBeNull();
  });

  it('has no code when the error body is not JSON', async () => {
    const d = deps(new Response('<html>Bad gateway</html>', { status: 502 }));
    const error = await apiFetch('/api/v1/x', {}, d).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBeNull();
  });
});
