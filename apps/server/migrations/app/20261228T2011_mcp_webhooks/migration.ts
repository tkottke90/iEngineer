#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/07df64839f556cfa793798ac4f2d082b3c04774b247b6d2c4ab6ad64201f1404/contract';
import startContract from '../../snapshots/07df64839f556cfa793798ac4f2d082b3c04774b247b6d2c4ab6ad64201f1404/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/82e92e2ee982f26f37376e92852f7d4a2e364fd6e875c7cf65c99de254c27f8d/contract';
import endContract from '../../snapshots/82e92e2ee982f26f37376e92852f7d4a2e364fd6e875c7cf65c99de254c27f8d/contract.json' with { type: 'json' };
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
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
