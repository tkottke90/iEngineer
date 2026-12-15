#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/4358841f5dc30bc50da7567c8bb5c3d8dd5625c04f7760442446e476f307e37d/contract';
import endContract from '../../snapshots/4358841f5dc30bc50da7567c8bb5c3d8dd5625c04f7760442446e476f307e37d/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d2b0ca256582cb48defe81df8c7eb2ffe6bfdb9769399456aa11ab758f1e952f/contract';
import startContract from '../../snapshots/d2b0ca256582cb48defe81df8c7eb2ffe6bfdb9769399456aa11ab758f1e952f/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'fuel_settings',
        columns: [
          col('car_name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('fuel_per_lap', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('stop_fill', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('track_name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updated_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('updated_by', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['car_name', 'track_name'], { name: 'fuel_settings_pkey' })],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
