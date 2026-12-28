#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/1588950f814ce4d80e7766665918e20b1a6b5c6f8bff79418853cb7627452702/contract';
import startContract from '../../snapshots/1588950f814ce4d80e7766665918e20b1a6b5c6f8bff79418853cb7627452702/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/92faf606f2569775ac5dfb4127b456fb73aae2b395fb2771fae1c0f1174554fb/contract';
import endContract from '../../snapshots/92faf606f2569775ac5dfb4127b456fb73aae2b395fb2771fae1c0f1174554fb/contract.json' with { type: 'json' };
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
        table: 'mcp_tokens',
        columns: [
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('expires_at', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('last_used_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('scopes', 'text[]', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1', many: true },
          }),
          col('token_hash', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'mcp_tokens_pkey' }),
          checkExpression(
            'mcp_tokens_scopes_elem_not_null_de6fcc8e',
            sql`array_position("scopes", NULL) IS NULL`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'mcp_webhooks',
        columns: [
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('last_delivery_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('last_status', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('secret', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('token_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('types', 'text[]', { notNull: true, codecRef: { codecId: 'pg/text@1', many: true } }),
          col('url', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['token_id'], { name: 'mcp_webhooks_pkey' }),
          checkExpression(
            'mcp_webhooks_types_elem_not_null_5125500c',
            sql`array_position("types", NULL) IS NULL`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'overlay_file_backups',
        columns: [
          col('content', 'bytea', { codecRef: { codecId: 'pg/bytea@1' } }),
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('overlay_id', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('path', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['overlay_id', 'path'], { name: 'overlay_file_backups_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'overlay_style_file_backups',
        columns: [
          col('content', 'bytea', { codecRef: { codecId: 'pg/bytea@1' } }),
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('path', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('style_id', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
        ],
        constraints: [
          primaryKey(['style_id', 'path'], { name: 'overlay_style_file_backups_pkey' }),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'users',
        column: col('last_web_use', 'timestamptz(6)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
        }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'mcp_tokens',
        constraint: 'mcp_tokens_hash_key',
        columns: ['token_hash'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'mcp_tokens',
        index: 'mcp_tokens_user_id_idx',
        columns: ['user_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'mcp_tokens',
        foreignKey: {
          name: 'mcp_tokens_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'mcp_webhooks',
        foreignKey: {
          name: 'mcp_webhooks_token_id_fkey',
          columns: ['token_id'],
          references: { schema: 'public', table: 'mcp_tokens', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'overlay_file_backups',
        foreignKey: {
          name: 'overlay_file_backups_overlay_id_fkey',
          columns: ['overlay_id'],
          references: { schema: 'public', table: 'overlays', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'overlay_style_file_backups',
        foreignKey: {
          name: 'overlay_style_file_backups_style_id_fkey',
          columns: ['style_id'],
          references: { schema: 'public', table: 'overlay_styles', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
