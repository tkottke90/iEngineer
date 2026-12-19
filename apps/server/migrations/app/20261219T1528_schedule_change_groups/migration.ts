#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2540098fb13671c24b9202ef60c90405e84228125f01dcae4d5a7ec16a2bcf21/contract';
import endContract from '../../snapshots/2540098fb13671c24b9202ef60c90405e84228125f01dcae4d5a7ec16a2bcf21/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/bb6bdb6a6a53ec85edebde3102221499d469781b5028f28c62ce0015e7b0f352/contract';
import startContract from '../../snapshots/bb6bdb6a6a53ec85edebde3102221499d469781b5028f28c62ce0015e7b0f352/contract.json' with { type: 'json' };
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
        table: 'schedule_change_groups',
        columns: [
          col('action', 'text', {
            notNull: true,
            default: lit('edit'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('id', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('restore_to', 'int8', { codecRef: { codecId: 'pg/int8@1' } }),
          col('reverts', 'int8', { codecRef: { codecId: 'pg/int8@1' } }),
          col('schedule_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('scope', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('undone_by', 'int8', { codecRef: { codecId: 'pg/int8@1' } }),
          col('user_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'schedule_change_groups_pkey' }),
          checkExpression(
            'schedule_change_groups_action_check',
            sql`(action = ANY (ARRAY['edit'::text, 'undo'::text, 'restore'::text]))`,
          ),
          checkExpression(
            'schedule_change_groups_scope_check',
            sql`(scope = ANY (ARRAY['setup'::text, 'plan'::text, 'member'::text]))`,
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedule_changes',
        column: col('group_id', 'int8', { codecRef: { codecId: 'pg/int8@1' } }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_change_groups',
        index: 'schedule_change_groups_restore_to_idx_46f3a44c',
        columns: ['restore_to'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_change_groups',
        index: 'schedule_change_groups_reverts_idx_ab720a04',
        columns: ['reverts'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_change_groups',
        index: 'schedule_change_groups_schedule_id_idx',
        columns: ['schedule_id', 'id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_change_groups',
        index: 'schedule_change_groups_undone_by_idx_096adb63',
        columns: ['undone_by'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_change_groups',
        index: 'schedule_change_groups_user_id_idx_6c952402',
        columns: ['user_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_changes',
        index: 'schedule_changes_group_id_idx',
        columns: ['group_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_change_groups',
        foreignKey: {
          name: 'schedule_change_groups_restore_to_fkey',
          columns: ['restore_to'],
          references: { schema: 'public', table: 'schedule_change_groups', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_change_groups',
        foreignKey: {
          name: 'schedule_change_groups_reverts_fkey',
          columns: ['reverts'],
          references: { schema: 'public', table: 'schedule_change_groups', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_change_groups',
        foreignKey: {
          name: 'schedule_change_groups_schedule_id_fkey',
          columns: ['schedule_id'],
          references: { schema: 'public', table: 'schedules', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_change_groups',
        foreignKey: {
          name: 'schedule_change_groups_undone_by_fkey',
          columns: ['undone_by'],
          references: { schema: 'public', table: 'schedule_change_groups', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_change_groups',
        foreignKey: {
          name: 'schedule_change_groups_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_changes',
        foreignKey: {
          name: 'schedule_changes_group_id_fkey',
          columns: ['group_id'],
          references: { schema: 'public', table: 'schedule_change_groups', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
