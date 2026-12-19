import { describe, expect, it, vi } from 'vitest';
import { apiFetch, ApiError, apiSend, apiUpload, UnauthorizedError, type ApiDeps } from './api';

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
      expect.objectContaining({
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      }),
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
    const d = deps(
      new Response(body, { status: 503, headers: { 'Content-Type': 'application/json' } }),
    );
    const error = await apiFetch('/api/v1/x', {}, d).catch((e: unknown) => e);
    expect((error as ApiError).code).toBe('schema_outdated');
  });

  it('has no code when the error body has no details', async () => {
    const d = deps(
      new Response(JSON.stringify({ message: 'Internal server error' }), { status: 500 }),
    );
    const error = await apiFetch('/api/v1/x', {}, d).catch((e: unknown) => e);
    expect((error as ApiError).code).toBeNull();
  });

  it('has no code when the error body is not JSON', async () => {
    const d = deps(new Response('<html>Bad gateway</html>', { status: 502 }));
    const error = await apiFetch('/api/v1/x', {}, d).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBeNull();
  });

  it("carries the server's message from the error body", async () => {
    const body = JSON.stringify({
      message: 'Slug "board" is already used',
      details: { code: 'exists' },
    });
    const d = deps(new Response(body, { status: 409 }));
    const error = (await apiFetch('/api/v1/x', {}, d).catch((e: unknown) => e)) as ApiError;
    expect(error.serverMessage).toBe('Slug "board" is already used');
    expect(error.code).toBe('exists');
  });

  it('has no server message when the error body has none', async () => {
    const d = deps(new Response('<html>Bad gateway</html>', { status: 502 }));
    const error = (await apiFetch('/api/v1/x', {}, d).catch((e: unknown) => e)) as ApiError;
    expect(error.serverMessage).toBeNull();
  });

  it('resolves undefined for a reply with no content', async () => {
    const d = deps(new Response(null, { status: 204 }));
    await expect(apiFetch('/api/v1/x', { method: 'DELETE' }, d)).resolves.toBeUndefined();
  });
});

describe('apiSend', () => {
  it('sends the body as JSON with the method', async () => {
    const d = deps(new Response(JSON.stringify({ ok: 1 }), { status: 201 }));
    await expect(apiSend('POST', '/api/v1/x', { slug: 'board' }, d)).resolves.toEqual({ ok: 1 });
    const [path, init] = d.fetch.mock.calls[0];
    expect(path).toBe('/api/v1/x');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe('{"slug":"board"}');
    expect((init?.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('sends no body when there is none', async () => {
    const d = deps(new Response(null, { status: 204 }));
    await apiSend('DELETE', '/api/v1/x', undefined, d);
    expect(d.fetch.mock.calls[0][1]?.body).toBeUndefined();
  });
});

describe('apiUpload', () => {
  it('posts the form as it is, leaving the Content-Type to the browser', async () => {
    const d = deps(new Response(JSON.stringify({ saved: [] }), { status: 200 }));
    const form = new FormData();
    form.append('file', new Blob(['x']), 'logo.png');
    await expect(apiUpload('/api/v1/x', form, d)).resolves.toEqual({ saved: [] });
    const init = d.fetch.mock.calls[0][1];
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(form);
    expect((init?.headers as Record<string, string>)['Content-Type']).toBeUndefined();
  });
});
