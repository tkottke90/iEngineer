import { describe, expect, it, vi } from 'vitest';
import { downloadUrl, fetchClientDownloads } from './downloads.service';

describe('fetchClientDownloads', () => {
  it('reads /api/v1/downloads', async () => {
    const body = { version: '1.1.0', files: [] };
    const fetcher = vi.fn().mockResolvedValue(body);
    await expect(fetchClientDownloads(fetcher)).resolves.toEqual(body);
    expect(fetcher).toHaveBeenCalledWith('/api/v1/downloads');
  });
});

describe('downloadUrl', () => {
  it('names the kind under /api/v1/downloads', () => {
    expect(downloadUrl('exe')).toBe('/api/v1/downloads/exe');
    expect(downloadUrl('msi')).toBe('/api/v1/downloads/msi');
  });
});
