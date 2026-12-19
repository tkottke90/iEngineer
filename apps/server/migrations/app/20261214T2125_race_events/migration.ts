#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/6d1c8fb9f406c8b83c5485d4bc15d9646969c3f492d6ff14bbc9008914979aa8/contract';
import startContract from '../../snapshots/6d1c8fb9f406c8b83c5485d4bc15d9646969c3f492d6ff14bbc9008914979aa8/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d2b0ca256582cb48defe81df8c7eb2ffe6bfdb9769399456aa11ab758f1e952f/contract';
import endContract from '../../snapshots/d2b0ca256582cb48defe81df8c7eb2ffe6bfdb9769399456aa11ab758f1e952f/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'race_events',
        columns: [
          col('car_idx', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('lap', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('lap_dist_pct', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('payload', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('session_time', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('ts', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'], { name: 'race_events_pkey' })],
      }),
      this.createIndex({
        schema: 'public',
        table: 'race_events',
        index: 'race_events_session_ts_idx',
        columns: ['session_key', 'ts', 'id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'race_events',
        index: 'race_events_session_type_idx',
        columns: ['session_key', 'type'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
