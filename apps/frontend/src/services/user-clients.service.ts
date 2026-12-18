import { apiFetch, apiSend } from './api';

/** A desktop client registered to the caller (Docs/Specs/preferences.md §1). */
export interface UserClient {
  clientId: string;
  registeredAt: Date;
  /** Null when its presence was never seen. */
  lastSeenAt: Date | null;
  /** Its camera presence is current: the app is running and signed in. */
  connected: boolean;
}

interface ClientJson {
  clientId: string;
  registeredAt: string;
  lastSeenAt: string | null;
  connected: boolean;
}

const BASE = '/api/v1/users/me/clients';

export async function listUserClients(
  fetcher = apiFetch<{ clients: ClientJson[] }>,
): Promise<UserClient[]> {
  const { clients } = await fetcher(BASE);
  return clients.map((c) => ({
    clientId: c.clientId,
    registeredAt: new Date(c.registeredAt),
    lastSeenAt: c.lastSeenAt === null ? null : new Date(c.lastSeenAt),
    connected: c.connected,
  }));
}

/** Unregisters the client: the app on that PC loses its Redis connection until it signs in again. */
export async function removeUserClient(clientId: string, sender = apiSend<void>): Promise<void> {
  await sender('DELETE', `${BASE}/${encodeURIComponent(clientId)}`);
}

export const userClientsApi = { list: listUserClients, remove: removeUserClient };
