import { describe, expect, it, vi } from 'vitest';
import { listUserClients, removeUserClient } from './user-clients.service';

describe('listUserClients', () => {
  it("reads the caller's clients with their dates", async () => {
    const fetcher = vi.fn().mockResolvedValue({
      clients: [
        {
          clientId: 'a',
          registeredAt: '2026-12-12T10:00:00.000Z',
          lastSeenAt: '2026-12-18T21:40:00.000Z',
          connected: true,
          clientVersion: '1.3.0',
        },
        {
          clientId: 'b',
          registeredAt: '2026-11-03T10:00:00.000Z',
          lastSeenAt: null,
          connected: false,
          clientVersion: null,
        },
      ],
    });

    expect(await listUserClients(fetcher)).toEqual([
      {
        clientId: 'a',
        registeredAt: new Date('2026-12-12T10:00:00.000Z'),
        lastSeenAt: new Date('2026-12-18T21:40:00.000Z'),
        connected: true,
        clientVersion: '1.3.0',
      },
      {
        clientId: 'b',
        registeredAt: new Date('2026-11-03T10:00:00.000Z'),
        lastSeenAt: null,
        connected: false,
        clientVersion: null,
      },
    ]);
    expect(fetcher).toHaveBeenCalledWith('/api/v1/users/me/clients');
  });
});

describe('removeUserClient', () => {
  it('sends DELETE for the client', async () => {
    const sender = vi.fn().mockResolvedValue(undefined);

    await removeUserClient('6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f', sender);

    expect(sender).toHaveBeenCalledWith(
      'DELETE',
      '/api/v1/users/me/clients/6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f',
    );
  });
});
