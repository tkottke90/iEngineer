#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/0742fea21342917ebf8ac67b92211980b6af47bc484ab03da4778793597869a2/contract';
import startContract from '../../snapshots/0742fea21342917ebf8ac67b92211980b6af47bc484ab03da4778793597869a2/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/1baf40bfa4acd16eb9407400849871ae4b56a03b60f9bc11a5d3b514b8405a3c/contract';
import endContract from '../../snapshots/1baf40bfa4acd16eb9407400849871ae4b56a03b60f9bc11a5d3b514b8405a3c/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'shot_computers',
        columns: [
          col('camera_client_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('obs_client_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['user_id'], { name: 'shot_computers_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'shots',
        columns: [
          col('content', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updated_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'], { name: 'shots_pkey' })],
      }),
      this.addUnique({
        schema: 'public',
        table: 'shots',
        constraint: 'shots_user_name_key',
        columns: ['user_id', 'name'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'shot_computers',
        foreignKey: {
          name: 'shot_computers_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'shots',
        foreignKey: {
          name: 'shots_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
