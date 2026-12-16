#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/4358841f5dc30bc50da7567c8bb5c3d8dd5625c04f7760442446e476f307e37d/contract';
import startContract from '../../snapshots/4358841f5dc30bc50da7567c8bb5c3d8dd5625c04f7760442446e476f307e37d/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a2e6aa7ee17ef42641ea8e60a02b8b4eb3889da7bf101c52c89e260cc2e44971/contract';
import endContract from '../../snapshots/a2e6aa7ee17ef42641ea8e60a02b8b4eb3889da7bf101c52c89e260cc2e44971/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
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
        table: 'overlay_style_viewers',
        columns: [
          col('group_name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('style_id', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('user_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'overlay_style_viewers_pkey' }),
          checkExpression(
            'overlay_style_viewers_one_principal',
            sql`(num_nonnulls(user_id, group_name) = 1)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'overlay_viewers',
        columns: [
          col('group_name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('overlay_id', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('user_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'overlay_viewers_pkey' }),
          checkExpression(
            'overlay_viewers_one_principal',
            sql`(num_nonnulls(user_id, group_name) = 1)`,
          ),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'overlay_styles',
        column: col('owner_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'overlays',
        column: col('owner_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'overlay_style_viewers',
        index: 'overlay_style_viewers_group_key',
        columns: ['style_id', 'group_name'],
        extras: { where: sql`(group_name IS NOT NULL)`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'overlay_style_viewers',
        index: 'overlay_style_viewers_style_id_idx_cc3dbe7b',
        columns: ['style_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'overlay_style_viewers',
        index: 'overlay_style_viewers_user_id_idx_6c952402',
        columns: ['user_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'overlay_style_viewers',
        index: 'overlay_style_viewers_user_key',
        columns: ['style_id', 'user_id'],
        extras: { where: sql`(user_id IS NOT NULL)`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'overlay_styles',
        index: 'overlay_styles_owner_id_idx_ade9f347',
        columns: ['owner_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'overlay_viewers',
        index: 'overlay_viewers_group_key',
        columns: ['overlay_id', 'group_name'],
        extras: { where: sql`(group_name IS NOT NULL)`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'overlay_viewers',
        index: 'overlay_viewers_overlay_id_idx_eaa8810d',
        columns: ['overlay_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'overlay_viewers',
        index: 'overlay_viewers_user_id_idx_6c952402',
        columns: ['user_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'overlay_viewers',
        index: 'overlay_viewers_user_key',
        columns: ['overlay_id', 'user_id'],
        extras: { where: sql`(user_id IS NOT NULL)`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'overlays',
        index: 'overlays_owner_id_idx_ade9f347',
        columns: ['owner_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'overlay_style_viewers',
        foreignKey: {
          name: 'overlay_style_viewers_style_id_fkey',
          columns: ['style_id'],
          references: { schema: 'public', table: 'overlay_styles', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'overlay_style_viewers',
        foreignKey: {
          name: 'overlay_style_viewers_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'overlay_styles',
        foreignKey: {
          name: 'overlay_styles_owner_id_fkey',
          columns: ['owner_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'overlay_viewers',
        foreignKey: {
          name: 'overlay_viewers_overlay_id_fkey',
          columns: ['overlay_id'],
          references: { schema: 'public', table: 'overlays', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'overlay_viewers',
        foreignKey: {
          name: 'overlay_viewers_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'overlays',
        foreignKey: {
          name: 'overlays_owner_id_fkey',
          columns: ['owner_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
