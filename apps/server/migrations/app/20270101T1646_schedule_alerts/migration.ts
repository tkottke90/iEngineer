#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/1a653da6dd000b180ec34d8181c9ac4b5497a18db76ebd3d93827f6328abdb1f/contract';
import endContract from '../../snapshots/1a653da6dd000b180ec34d8181c9ac4b5497a18db76ebd3d93827f6328abdb1f/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ab8209f393a9dbab6588b6dc1c54b77344044dbde201e0b98547af32d3934a89/contract';
import startContract from '../../snapshots/ab8209f393a9dbab6588b6dc1c54b77344044dbde201e0b98547af32d3934a89/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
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
        table: 'schedule_alerts',
        columns: [
          col('acked_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('announced_start', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('attempts', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('channel_id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('kind', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('message_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('replaced_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('schedule_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('sent_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('shown_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('shown_start', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('slots', 'int2[]', { notNull: true, codecRef: { codecId: 'pg/int2@1', many: true } }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'schedule_alerts_pkey' }),
          checkExpression(
            'schedule_alerts_kind_check',
            sql`(kind = ANY (ARRAY['turn'::text, 'early_pit'::text, 'handover'::text]))`,
          ),
          checkExpression(
            'schedule_alerts_slots_elem_not_null_5b331b5b',
            sql`array_position("slots", NULL) IS NULL`,
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('alert_times', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('discord_channel_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('discord_guild_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'users',
        column: col('discord_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'users',
        column: col('discord_name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'users',
        constraint: 'users_discord_id_key',
        columns: ['discord_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_alerts',
        index: 'schedule_alerts_schedule_id_idx',
        columns: ['schedule_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_alerts',
        index: 'schedule_alerts_user_id_idx',
        columns: ['user_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_alerts',
        foreignKey: {
          name: 'schedule_alerts_schedule_id_fkey',
          columns: ['schedule_id'],
          references: { schema: 'public', table: 'schedules', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_alerts',
        foreignKey: {
          name: 'schedule_alerts_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
