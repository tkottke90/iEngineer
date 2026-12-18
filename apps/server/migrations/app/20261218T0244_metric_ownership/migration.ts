#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/474cbea8c86f7458c6824e0a9234b1076e81fd22095e4c3b8642a087bb7be9d0/contract';
import startContract from '../../snapshots/474cbea8c86f7458c6824e0a9234b1076e81fd22095e4c3b8642a087bb7be9d0/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/e4dc7eeb596637a32f8cda646818c0f513d5edf750352c69b0ebe86f8118656f/contract';
import endContract from '../../snapshots/e4dc7eeb596637a32f8cda646818c0f513d5edf750352c69b0ebe86f8118656f/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, rawSql, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      // Metrics become owned (Docs/Specs/metric-builder.md §1). The database was never deployed, so the user metrics
      // that exist are local dev data: they are deleted rather than given an owner. Built-ins are kept.
      rawSql({
        id: 'data.metrics.user_metrics',
        label: 'Delete metrics that are not built-in',
        operationClass: 'data',
        target: {
          id: 'postgres',
          details: { schema: 'public', objectType: 'table', name: 'metrics' },
        },
        precheck: [],
        execute: [
          {
            description: 'delete every metric that is not built-in',
            sql: 'DELETE FROM "public"."metrics" WHERE NOT "builtin"',
          },
        ],
        postcheck: [
          {
            description: 'verify only built-in metrics remain',
            sql: 'SELECT NOT EXISTS (SELECT 1 AS "one" FROM "public"."metrics" WHERE NOT "builtin") AS "result"',
            params: [],
          },
        ],
      }),
      this.dropConstraint({ schema: 'public', table: 'metrics', constraint: 'metrics_name_key' }),
      this.dropColumn({ schema: 'public', table: 'metrics', column: 'exposed' }),
      this.dropIndex({ schema: 'public', table: 'metrics', index: 'metrics_slug_key' }),
      this.addColumn({
        schema: 'public',
        table: 'metrics',
        column: col('user_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'metrics',
        constraint: 'metrics_user_slug_required',
        expression: sql`((user_id IS NULL) OR (slug IS NOT NULL))`,
      }),
      this.createIndex({
        schema: 'public',
        table: 'metrics',
        index: 'metrics_builtin_name_key',
        columns: ['name'],
        extras: { where: sql`(user_id IS NULL)`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'metrics',
        index: 'metrics_builtin_slug_key',
        columns: ['slug'],
        extras: { where: sql`((user_id IS NULL) AND (slug IS NOT NULL))`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'metrics',
        index: 'metrics_user_id_idx_6c952402',
        columns: ['user_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'metrics',
        index: 'metrics_user_name_key',
        columns: ['user_id', 'name'],
        extras: { where: sql`(user_id IS NOT NULL)`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'metrics',
        index: 'metrics_user_slug_key',
        columns: ['user_id', 'slug'],
        extras: { where: sql`(user_id IS NOT NULL)`, unique: true },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'metrics',
        foreignKey: {
          name: 'metrics_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
