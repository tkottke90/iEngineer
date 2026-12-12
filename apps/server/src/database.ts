import type { Contract } from './prisma/contract.d';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import contractJson from './prisma/contract.json' with { type: 'json' };
import { Application } from 'express';
import { DatabaseConfigSchema } from './types/config';

export const contract = contractFromJson<Contract>(contractJson);

export function setupDatabase(app: Application) {
  const config = app.config.getSection('database', DatabaseConfigSchema);

  const db = postgres({ contract, url: config.url });

  app.logger.info('Database Connected')

  return db;
}

export type Db = ReturnType<typeof setupDatabase>;
