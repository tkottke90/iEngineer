#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/240a0b30ec3bfa28752843a2396b84ae8b2337812e2b47080abcd494b93acdc2/contract';
import startContract from '../../snapshots/240a0b30ec3bfa28752843a2396b84ae8b2337812e2b47080abcd494b93acdc2/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a80e4e1eab4e4ca4c4553017a7a3cc34d7e2bf097de070668cc535d3c7970e3f/contract';
import endContract from '../../snapshots/a80e4e1eab4e4ca4c4553017a7a3cc34d7e2bf097de070668cc535d3c7970e3f/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'discord_session_notices',
        columns: [
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['user_id', 'session_key'], { name: 'discord_session_notices_pkey' }),
        ],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'discord_session_notices',
        foreignKey: {
          name: 'discord_session_notices_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
