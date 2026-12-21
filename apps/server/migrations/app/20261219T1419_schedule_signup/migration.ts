#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/14e47a2fa6a683aa12074437288e16cc0c83aa83851fa43b5348b38d06838017/contract';
import startContract from '../../snapshots/14e47a2fa6a683aa12074437288e16cc0c83aa83851fa43b5348b38d06838017/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/33a1e6bbeac4468c6d53dc7a41820c193b517cb763d7519ba447b6937b899286/contract';
import endContract from '../../snapshots/33a1e6bbeac4468c6d53dc7a41820c193b517cb763d7519ba447b6937b899286/contract.json' with { type: 'json' };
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
        table: 'schedule_positions',
        columns: [
          col('role', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('schedule_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('slot_no', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('updated_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['schedule_id', 'slot_no', 'role'], { name: 'schedule_positions_pkey' }),
          checkExpression(
            'schedule_positions_role_check',
            sql`(role = ANY (ARRAY['driver'::text, 'spotter'::text]))`,
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedule_members',
        column: col('alert_lead_min', 'int4', {
          notNull: true,
          default: lit(10),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedule_members',
        column: col('availability', 'jsonb', {
          notNull: true,
          default: lit({}),
          codecRef: { codecId: 'pg/jsonb@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedule_members',
        column: col('availability_set_at', 'timestamptz(6)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedule_members',
        column: col('preferences_set_at', 'timestamptz(6)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedule_members',
        column: col('preferred_hours', 'int2[]', {
          notNull: true,
          default: lit([]),
          codecRef: { codecId: 'pg/int2@1', many: true },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedule_members',
        column: col('target_stints', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedule_members',
        column: col('time_zone', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'schedule_members',
        constraint: 'schedule_members_preferred_hours_elem_not_null_8a8a45fb',
        expression: sql`array_position("preferred_hours", NULL) IS NULL`,
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_positions',
        index: 'schedule_positions_user_id_idx',
        columns: ['user_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_positions',
        foreignKey: {
          name: 'schedule_positions_schedule_id_fkey',
          columns: ['schedule_id'],
          references: { schema: 'public', table: 'schedules', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_positions',
        foreignKey: {
          name: 'schedule_positions_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
