import { loadConfig, type ConfigManager } from '@tkottke90/config-manager';
import { config as loadEnv } from 'dotenv';
import ConfigSchema from './types/config.js';

export const APP_NAME = 'iEngineer-Server';

/** The server's config, as the server and the migration gate (src/scripts/db-gate.ts) both load it. */
export function loadServerConfig(): ConfigManager {
  loadEnv();

  return loadConfig({
    appName: APP_NAME,
    schema: ConfigSchema,
    configDir: process.env.CONFIG_DIR ?? '../../.config-local',
  });
}
