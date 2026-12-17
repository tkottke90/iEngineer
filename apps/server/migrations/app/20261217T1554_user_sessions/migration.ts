#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/5e1b99f1ab976225e3e21224413e59edbb6e631abd0c4a5707513fb42c37420f/contract';
import startContract from '../../snapshots/5e1b99f1ab976225e3e21224413e59edbb6e631abd0c4a5707513fb42c37420f/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/6728f56fba35b5976befd6853daa939e3758a18b118c467cc761940469311653/contract';
import endContract from '../../snapshots/6728f56fba35b5976befd6853daa939e3758a18b118c467cc761940469311653/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'user_sessions',
        columns: [
          col('car_idx', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('source', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['user_id', 'session_key', 'source'], { name: 'user_sessions_pkey' }),
          checkExpression(
            'user_sessions_source_check',
            sql`(source = ANY (ARRAY['client'::text, 'iracing_id'::text]))`,
          ),
        ],
      }),
      this.createIndex({
        schema: 'public',
        table: 'user_sessions',
        index: 'user_sessions_session_key_idx',
        columns: ['session_key'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'user_sessions',
        index: 'user_sessions_user_id_idx_6c952402',
        columns: ['user_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'user_sessions',
        foreignKey: {
          name: 'user_sessions_session_key_fkey',
          columns: ['session_key'],
          references: { schema: 'public', table: 'sessions', columns: ['session_key'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'user_sessions',
        foreignKey: {
          name: 'user_sessions_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
