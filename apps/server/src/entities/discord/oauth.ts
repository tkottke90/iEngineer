import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { DiscordLinkStatus } from '@iracing-engineer/types';
import type { UserDao } from '../../dao/users.dao.js';
import { DiscordError } from '../../errors/discord-error.js';

// Connect Discord (Docs/Specs/discord-schedule-alerts.md §1): OAuth2 for the user's id and name, with one application
// per server. The access token is used once and never kept.

const API = 'https://discord.com/api/v10';
const STATE_MS = 10 * 60_000;

export interface DiscordOauthApp {
  clientId: string;
  clientSecret: string;
}

interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
}

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error(`Discord answered ${response.status}`);
  return (await response.json()) as T;
}

// Every OAuth call goes through this object so tests can stub it, as `discordRest` does.
export const discordOauth = {
  async exchange(app: DiscordOauthApp, code: string, redirectUri: string): Promise<string> {
    const response = await fetch(`${API}/oauth2/token`, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: app.clientId,
        client_secret: app.clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    return (await json<{ access_token: string }>(response)).access_token;
  },
  async me(accessToken: string): Promise<DiscordUser> {
    const response = await fetch(`${API}/users/@me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    return json<DiscordUser>(response);
  },
};

export interface DiscordLinkDeps {
  /** `discord.secretKey`, which also signs the OAuth `state`. */
  key: Buffer;
  /** `discord.oauth`, or null when the server has no app for linking. */
  oauth: DiscordOauthApp | null;
  publicUrl: () => string | null;
  users: Pick<UserDao, 'setDiscord' | 'clearDiscord' | 'discordOf'>;
  logger: Pick<NamespacedLogger, 'warn'>;
  clock?: () => Date;
}

export type LinkResult = 'ok' | 'taken' | 'failed';

export class DiscordLink {
  readonly #clock: () => Date;

  constructor(private readonly deps: DiscordLinkDeps) {
    this.#clock = deps.clock ?? (() => new Date());
  }

  async status(userId: number): Promise<DiscordLinkStatus> {
    const account = (await this.deps.users.discordOf([userId])).get(userId);
    return {
      available: this.deps.oauth !== null && this.deps.publicUrl() !== null,
      account: account ? { name: account.name } : null,
    };
  }

  /** Discord's consent page for this user. */
  start(userId: number): string {
    const { app, redirectUri } = this.#setup();
    const url = new URL('https://discord.com/oauth2/authorize');
    url.searchParams.set('client_id', app.clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'identify');
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', this.#state(userId));
    return url.href;
  }

  /** Finishes what `start` began. Never throws: the page shows which of the three happened. */
  async finish(userId: number, code: string | null, state: string): Promise<LinkResult> {
    if (code === null || !this.#stateIsFor(userId, state)) return 'failed';
    try {
      const { app, redirectUri } = this.#setup();
      const me = await discordOauth.me(await discordOauth.exchange(app, code, redirectUri));
      const linked = await this.deps.users.setDiscord(userId, {
        id: me.id,
        name: me.global_name ?? me.username,
      });
      return linked === 'taken' ? 'taken' : 'ok';
    } catch (err) {
      this.deps.logger.warn('Connecting a Discord account failed', {
        userId,
        error: String((err as Error)?.message ?? err),
      });
      return 'failed';
    }
  }

  async unlink(userId: number): Promise<void> {
    await this.deps.users.clearDiscord(userId);
  }

  #setup(): { app: DiscordOauthApp; redirectUri: string } {
    const publicUrl = this.deps.publicUrl();
    if (!this.deps.oauth || !publicUrl) {
      throw new DiscordError('off', 'Connecting Discord accounts is not set up on this server');
    }
    return { app: this.deps.oauth, redirectUri: `${publicUrl}/api/v1/discord/link/callback` };
  }

  #sign(payload: string): string {
    return createHmac('sha256', this.deps.key)
      .update(`discord-link:${payload}`)
      .digest('base64url');
  }

  #state(userId: number): string {
    const expires = this.#clock().getTime() + STATE_MS;
    const payload = `${userId}.${expires}.${randomBytes(8).toString('base64url')}`;
    return `${payload}.${this.#sign(payload)}`;
  }

  #stateIsFor(userId: number, state: string): boolean {
    const parts = state.split('.');
    if (parts.length !== 4) return false;
    const signature = Buffer.from(parts[3]!);
    const expected = Buffer.from(this.#sign(parts.slice(0, 3).join('.')));
    if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return false;
    return Number(parts[0]) === userId && Number(parts[1]) > this.#clock().getTime();
  }
}
