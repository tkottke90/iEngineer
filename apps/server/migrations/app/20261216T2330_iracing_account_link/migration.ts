#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/5e1b99f1ab976225e3e21224413e59edbb6e631abd0c4a5707513fb42c37420f/contract';
import endContract from '../../snapshots/5e1b99f1ab976225e3e21224413e59edbb6e631abd0c4a5707513fb42c37420f/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/7dbcc5be9124f2a04f9d855c6c88bd37c40aa95c4e5819a977df896866ecadbd/contract';
import startContract from '../../snapshots/7dbcc5be9124f2a04f9d855c6c88bd37c40aa95c4e5819a977df896866ecadbd/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'clients',
        columns: [
          col('client_id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('registered_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['client_id'], { name: 'clients_pkey' })],
      }),
      this.addColumn({
        schema: 'public',
        table: 'users',
        column: col('iracing_name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'users',
        column: col('iracing_pending_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'users',
        column: col('iracing_pending_name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'users',
        column: col('iracing_pending_reason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'clients',
        index: 'clients_user_id_idx',
        columns: ['user_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'clients',
        foreignKey: {
          name: 'clients_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
