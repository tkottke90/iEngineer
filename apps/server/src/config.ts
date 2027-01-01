import { loadConfig, type ConfigManager } from '@tkottke90/config-manager';
import { config as loadEnv } from 'dotenv';
import ConfigSchema, {
  ApiConfig,
  AuthConfigSchema,
  DiscordConfigSchema,
  RedisConfigSchema,
  type DesktopAuth,
} from './types/config.js';

export const APP_NAME = 'iEngineer-Server';

/** The server's config, as the server and the migration gate (src/scripts/db-gate.ts) both load it. */
export function loadServerConfig(): ConfigManager {
  loadEnv();

  return loadConfig({
    appName: APP_NAME,
    schema: ConfigSchema,
    configDir: process.env.CONFIG_DIR ?? '../../.config-local',
    // A deployed config is the user's file, often mounted read-only (Docs/Specs/release-deployment.md §3): CONFIG_WRITE_BACK=false
    // keeps the server from rewriting it, and a value it cannot accept stops the server instead of being replaced.
    writeBack: process.env.CONFIG_WRITE_BACK !== 'false',
  });
}

/** The configured public origin (`api.publicUrl`), or null when the browser's address is used. */
export function publicUrlOf(config: Pick<ConfigManager, 'getSection'>): string | null {
  return config.getSection('api', ApiConfig).publicUrl ?? null;
}

type Config = Pick<ConfigManager, 'getSection'>;

/** The app's address (Docs/Specs/auth-redirects.md): auth.redirectUrl, else api.publicUrl, else null. */
export function appUrlOf(config: Config): string | null {
  return config.getSection('auth', AuthConfigSchema).redirectUrl ?? publicUrlOf(config);
}

/** Where a failed sign-in goes: the app with `?login=failed`, which the dev page gate lets through. */
export function loginFailedUrl(config: Config): string {
  const app = appUrlOf(config);
  if (!app) return '/?login=failed';
  const url = new URL(app);
  url.searchParams.set('login', 'failed');
  return url.href;
}

/** Where logging out ends: the app, else the root of the callback's host. */
export function postLogoutUrlFor(config: Config): string {
  return (
    appUrlOf(config) ?? new URL('/', config.getSection('auth', AuthConfigSchema).callbackUrl).href
  );
}

/** The desktop client's provider (`auth.desktop`), or null when desktop sign-in is off. */
export function desktopAuthOf(config: Config): DesktopAuth | null {
  return config.getSection('auth', AuthConfigSchema).desktop ?? null;
}

/** The OIDC group of admins (`auth.adminGroup`), or null when there are none. */
export function adminGroupOf(config: Config): string | null {
  return config.getSection('auth', AuthConfigSchema).adminGroup ?? null;
}

/** The Redis address racing clients are given (`redis.clientUrl`), or null when none is configured. */
export function clientRedisUrlOf(config: Config): string | null {
  return config.getSection('redis', RedisConfigSchema).clientUrl ?? null;
}

/**
 * The key that encrypts Discord bot tokens (`discord.secretKey`), or null when Discord is off: unset, or
 * `${DISCORD_SECRET_KEY}` with the variable unset. Throws on a key that is not 32 bytes of base64, as a misconfigured
 * `auth.client` does, rather than running with tokens nobody can decrypt later.
 */
export function discordSecretKeyOf(config: Config): Buffer | null {
  const raw = config.getSection('discord', DiscordConfigSchema).secretKey?.trim();
  if (!raw) return null;
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32 || key.toString('base64') !== raw) {
    throw new Error('[discord.secretKey] must be 32 bytes, base64 (openssl rand -base64 32)');
  }
  return key;
}

/** The Discord app members connect their accounts through, or null unless both its id and secret are set. */
export function discordOauthOf(config: Config): { clientId: string; clientSecret: string } | null {
  const oauth = config.getSection('discord', DiscordConfigSchema).oauth;
  const clientId = oauth?.clientId?.trim();
  const clientSecret = oauth?.clientSecret?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}
