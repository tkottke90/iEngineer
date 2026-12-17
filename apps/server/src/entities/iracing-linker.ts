import type { SessionEvent } from '@iracing-engineer/types';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { UserDao } from '../dao/users.dao.js';
import type { ClientRegistry } from './client-registry.js';
import type { SessionMembership } from './session-membership.js';
import { LEGACY_CLIENT } from './telemetry-ingest.js';

/**
 * Links the iRacing account a registered client's player is driving to the user the client belongs to
 * (Docs/Specs/iracing-account-link.md §4). Called for every session event; the database work runs in the background so
 * the session path never waits on PostgreSQL. One sighting per client is handled once: session events repeat on every
 * YAML change.
 */
export class IracingLinker {
  readonly #handled = new Map<string, string>();

  constructor(
    private readonly registry: Pick<ClientRegistry, 'ownerOf'>,
    private readonly users: Pick<UserDao, 'noteIracing'>,
    private readonly logger: NamespacedLogger,
    private readonly membership?: Pick<SessionMembership, 'onIracingChange'>,
  ) {}

  /** Never rejects: a failure is logged and the sighting retried on the client's next session event. */
  async seen(clientId: string, event: SessionEvent): Promise<void> {
    if (!event.active || clientId === LEGACY_CLIENT || clientId.startsWith('replay-')) return;

    const userId = this.registry.ownerOf(clientId);
    const playerId = event.player_user_id;
    if (
      userId === null ||
      typeof playerId !== 'number' ||
      !Number.isInteger(playerId) ||
      playerId <= 0
    )
      return;

    const iracingId = String(playerId);
    if (this.#handled.get(clientId) === `${userId}:${iracingId}`) return;
    this.#handled.set(clientId, `${userId}:${iracingId}`);

    const name = event.drivers?.find((d) => d.user_id === playerId)?.user_name ?? null;
    try {
      const outcome = await this.users.noteIracing(userId, iracingId, name);
      this.logger.info('iRacing account seen', { clientId, userId, iracingId, outcome });
      // A new link backfilled the user's sessions; the live session follows it.
      if (outcome === 'linked') await this.membership?.onIracingChange(userId, null, iracingId);
    } catch (error) {
      this.#handled.delete(clientId);
      this.logger.warn(
        'An iRacing sighting could not be recorded; retrying on the next session event',
        {
          clientId,
          userId,
          error: String(error),
        },
      );
    }
  }
}
