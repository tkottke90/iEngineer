import type { Contract } from './prisma/contract.d';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import contractJson from './prisma/contract.json' with { type: 'json' };
import { Application } from 'express';
import type { z } from 'zod';
import { DatabaseConfigSchema } from './types/config.js';

export const contract = contractFromJson<Contract>(contractJson);

export function setupDatabase(app: Application) {
  const config = app.config.getSection('database', DatabaseConfigSchema);

  const db = postgres({ contract, url: connectionUrl(config) });
  app.database = db;

  app.logger.info('Database Connected');

  return db;
}

/** The server URL from config with the database name and credentials added; URL's setters percent-encode them. */
export function connectionUrl(config: z.infer<typeof DatabaseConfigSchema>): string {
  const url = new URL(config.url);

  url.username = config.username;
  url.password = config.password;
  url.pathname = `/${config.name}`;

  return url.href;
}

export type Db = ReturnType<typeof setupDatabase>;
