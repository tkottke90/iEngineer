#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/7d261c22664d0b82b0f57031aa05e37a4185bd24c67f99ec4d76e6510fb822a5/contract';
import endContract from '../../snapshots/7d261c22664d0b82b0f57031aa05e37a4185bd24c67f99ec4d76e6510fb822a5/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/b0e144582fa06d7e2ede688d60179f8636d44826702b4c35f4be300d41f97aae/contract';
import startContract from '../../snapshots/b0e144582fa06d7e2ede688d60179f8636d44826702b4c35f4be300d41f97aae/contract.json' with { type: 'json' };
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
        table: 'schedule_corrections',
        columns: [
          col('at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('field', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('schedule_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('target', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('target_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('user_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('value', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'schedule_corrections_pkey' }),
          checkExpression(
            'schedule_corrections_field_check',
            sql`(field = ANY (ARRAY['driver'::text, 'start'::text, 'end'::text, 'slot'::text, 'spotter'::text, 'kind'::text, 'repair'::text]))`,
          ),
          checkExpression(
            'schedule_corrections_target_check',
            sql`(target = ANY (ARRAY['stint'::text, 'stop'::text, 'period'::text]))`,
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'schedule_corrections',
        constraint: 'schedule_corrections_key',
        columns: ['schedule_id', 'session_key', 'target', 'target_key', 'field'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_corrections',
        index: 'schedule_corrections_user_id_idx_6c952402',
        columns: ['user_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_corrections',
        foreignKey: {
          name: 'schedule_corrections_schedule_id_fkey',
          columns: ['schedule_id'],
          references: { schema: 'public', table: 'schedules', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_corrections',
        foreignKey: {
          name: 'schedule_corrections_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
