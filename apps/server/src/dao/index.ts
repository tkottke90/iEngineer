import { Application } from 'express';
import type { Db } from '../prisma/db.js';
import { UserDao } from './users.dao.js';

export function DaoList(db: Db) {
  return {
    users: UserDao.createInstance(db),
  } as const;
}

export function setupDao(app: Application) {
  app.dao = DaoList(app.database)
}

export type Daos = ReturnType<typeof DaoList>;
