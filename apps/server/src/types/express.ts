import type { ConfigManager } from '@tkottke90/config-manager';
import type { NamespacedLogger } from '@tkottke90/logger';
import { Db } from '../database';
import { Daos } from '../dao';
import type { UserDTO } from '../dto/users.dto.js';
import type { RedisService } from '../entities/redis-service.js';
import type { StreamConsumer } from '../entities/stream-consumer.js';
import type { TelemetryStore } from '../entities/telemetry-store.js';
import type { CameraService } from '../entities/camera-service.js';

// passport types req.user as the global Express.User, which can only be augmented through its namespace. The auth
// strategies always authenticate a UserDTO.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface User extends UserDTO {}
  }
}

declare module 'express-serve-static-core' {
  interface Application {
    logger: NamespacedLogger;
    config: ConfigManager;
    database: Db;
    dao: Daos;
    redis: RedisService;
    telemetry: TelemetryStore;
    streams: StreamConsumer;
    camera: CameraService;
    start: () => void;
  }

  interface Request {
    logger: NamespacedLogger;
  }
}
