#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/14e47a2fa6a683aa12074437288e16cc0c83aa83851fa43b5348b38d06838017/contract';
import endContract from '../../snapshots/14e47a2fa6a683aa12074437288e16cc0c83aa83851fa43b5348b38d06838017/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a627d08f2c5a3649d511d7c87dafcd3c665b6ff91a321459a8a813895fa8521e/contract';
import startContract from '../../snapshots/a627d08f2c5a3649d511d7c87dafcd3c665b6ff91a321459a8a813895fa8521e/contract.json' with { type: 'json' };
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
        table: 'schedule_changes',
        columns: [
          col('after', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('before', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('id', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('kind', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('schedule_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('scope', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('target', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('undone_by', 'int8', { codecRef: { codecId: 'pg/int8@1' } }),
          col('user_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'schedule_changes_pkey' }),
          checkExpression(
            'schedule_changes_scope_check',
            sql`(scope = ANY (ARRAY['setup'::text, 'plan'::text]))`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'schedule_members',
        columns: [
          col('colour', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('joined_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('schedule_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['schedule_id', 'user_id'], { name: 'schedule_members_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'schedules',
        columns: [
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('duration_min', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('event', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('invite_token', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('lap_time_ms', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('max_stints_in_row', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('min_rest_min', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('min_stints', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('name', 'text', {
            notNull: true,
            default: lit('Untitled schedule'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('off_plan_min', 'int4', {
            notNull: true,
            default: lit(10),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('owner_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('repair_alerts', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('repair_threshold_s', 'int4', {
            notNull: true,
            default: lit(180),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('starts_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('status', 'text', {
            notNull: true,
            default: lit('draft'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('stint_min', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('updated_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'schedules_pkey' }),
          checkExpression(
            'schedules_status_check',
            sql`(status = ANY (ARRAY['draft'::text, 'signup_open'::text, 'final'::text, 'live'::text, 'completed'::text]))`,
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'schedules',
        constraint: 'schedules_invite_token_key',
        columns: ['invite_token'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_changes',
        index: 'schedule_changes_schedule_id_idx',
        columns: ['schedule_id', 'id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_changes',
        index: 'schedule_changes_undone_by_idx_096adb63',
        columns: ['undone_by'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_changes',
        index: 'schedule_changes_user_id_idx_6c952402',
        columns: ['user_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_members',
        index: 'schedule_members_user_id_idx',
        columns: ['user_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedules',
        index: 'schedules_owner_id_idx_ade9f347',
        columns: ['owner_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_changes',
        foreignKey: {
          name: 'schedule_changes_schedule_id_fkey',
          columns: ['schedule_id'],
          references: { schema: 'public', table: 'schedules', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_changes',
        foreignKey: {
          name: 'schedule_changes_undone_by_fkey',
          columns: ['undone_by'],
          references: { schema: 'public', table: 'schedule_changes', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_changes',
        foreignKey: {
          name: 'schedule_changes_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_members',
        foreignKey: {
          name: 'schedule_members_schedule_id_fkey',
          columns: ['schedule_id'],
          references: { schema: 'public', table: 'schedules', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_members',
        foreignKey: {
          name: 'schedule_members_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedules',
        foreignKey: {
          name: 'schedules_owner_id_fkey',
          columns: ['owner_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
