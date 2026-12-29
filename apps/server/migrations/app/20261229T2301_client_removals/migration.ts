#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/530b8bf9a743bcadb913429dad6e1a26a100316b9ffcaa06952ad8dffe607719/contract';
import startContract from '../../snapshots/530b8bf9a743bcadb913429dad6e1a26a100316b9ffcaa06952ad8dffe607719/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/ab8209f393a9dbab6588b6dc1c54b77344044dbde201e0b98547af32d3934a89/contract';
import endContract from '../../snapshots/ab8209f393a9dbab6588b6dc1c54b77344044dbde201e0b98547af32d3934a89/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'client_removals',
        columns: [
          col('client_id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('removed_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['client_id', 'user_id'], { name: 'client_removals_pkey' })],
      }),
      this.createIndex({
        schema: 'public',
        table: 'client_removals',
        index: 'client_removals_user_id_idx',
        columns: ['user_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'client_removals',
        foreignKey: {
          name: 'client_removals_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
