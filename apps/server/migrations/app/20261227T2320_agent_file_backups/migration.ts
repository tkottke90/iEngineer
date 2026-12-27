#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/07df64839f556cfa793798ac4f2d082b3c04774b247b6d2c4ab6ad64201f1404/contract';
import endContract from '../../snapshots/07df64839f556cfa793798ac4f2d082b3c04774b247b6d2c4ab6ad64201f1404/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/faa1a14429119be4efb1dbb25c97d0ec78063f218beb8c10aa80c89fa1fda536/contract';
import startContract from '../../snapshots/faa1a14429119be4efb1dbb25c97d0ec78063f218beb8c10aa80c89fa1fda536/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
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
