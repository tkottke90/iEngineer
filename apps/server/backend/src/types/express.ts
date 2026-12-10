import type { ConfigManager } from '@tkottke90/config-manager';
import type { NamespacedLogger } from '@tkottke90/logger';

declare module 'express-serve-static-core' {
  interface Application {
    logger: NamespacedLogger;
    config: ConfigManager;
    start: () => void;
  }

  interface Request {
    logger: NamespacedLogger;
  }
}
