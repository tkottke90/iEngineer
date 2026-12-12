import type { ConfigManager } from '@tkottke90/config-manager';
import type { NamespacedLogger } from '@tkottke90/logger';
import { Db } from '../database';
import { Daos } from '../dao';

declare module 'express-serve-static-core' {
  interface Application {
    logger: NamespacedLogger;
    config: ConfigManager;
    database: Db;
    dao: Daos;
    start: () => void;
  }

  interface Request {
    logger: NamespacedLogger;
  }
}
