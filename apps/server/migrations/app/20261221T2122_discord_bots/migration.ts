#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/240a0b30ec3bfa28752843a2396b84ae8b2337812e2b47080abcd494b93acdc2/contract';
import endContract from '../../snapshots/240a0b30ec3bfa28752843a2396b84ae8b2337812e2b47080abcd494b93acdc2/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ee0f57122a7f1766d217152bdcb98bbfe7e57e47fd40f919a3bf76d8485714a3/contract';
import startContract from '../../snapshots/ee0f57122a7f1766d217152bdcb98bbfe7e57e47fd40f919a3bf76d8485714a3/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'discord_bots',
        columns: [
          col('application_id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('bot_name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('channel_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('confirmed_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('confirmed_by_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('confirmed_by_name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('endpoint_verified_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('guild_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('post_error', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('post_error_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('public_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('test_message_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('test_nonce', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('test_sent_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('token_encrypted', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('token_rejected_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('updated_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['user_id'], { name: 'discord_bots_pkey' })],
      }),
      this.addUnique({
        schema: 'public',
        table: 'discord_bots',
        constraint: 'discord_bots_application_id_key',
        columns: ['application_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'discord_bots',
        foreignKey: {
          name: 'discord_bots_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
