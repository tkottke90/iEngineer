#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/0663e14e59cefa8bf26d8c6ac3b42cae0d3c681df3ba4d63c0e0692c73c73ce3/contract';
import startContract from '../../snapshots/0663e14e59cefa8bf26d8c6ac3b42cae0d3c681df3ba4d63c0e0692c73c73ce3/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/b218aaa48fdf9f05f0ab21ac73a608fab68acc52516768ed591fdee7a034801d/contract';
import endContract from '../../snapshots/b218aaa48fdf9f05f0ab21ac73a608fab68acc52516768ed591fdee7a034801d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'car_sample_buckets',
        columns: [
          col('ahead_car_idx', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('behind_car_idx', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('bucket', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('car_idx', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('class_ahead_car_idx', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('class_behind_car_idx', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('class_gap_ahead', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('class_gap_behind', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('class_position', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('gap_ahead', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('gap_behind', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('gap_to_leader', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('position', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('seq', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('x', 'float8', { notNull: true, codecRef: { codecId: 'pg/float8@1' } }),
        ],
        constraints: [
          primaryKey(['session_key', 'car_idx', 'seq'], { name: 'car_sample_buckets_pkey' }),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'car_sample_stats',
        columns: [
          col('car_idx', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('class_position_max', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('class_position_min', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('class_position_n', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('class_position_sum', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('driver_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('driver_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('first_ts', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('gap_to_leader_max', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('gap_to_leader_min', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('gap_to_leader_n', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('gap_to_leader_sum', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('lap', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('position_max', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('position_min', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('position_n', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('position_sum', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sub', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['session_key', 'car_idx', 'lap', 'sub', 'driver_key'], {
            name: 'car_sample_stats_pkey',
          }),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'telemetry_sample_stats',
        columns: [
          col('brake_max', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('brake_min', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('brake_n', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('brake_sum', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('car_idx', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('driver_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('driver_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('first_ts', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('fuel_level_max', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('fuel_level_min', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('fuel_level_n', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('fuel_level_sum', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('lap', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('speed_max', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('speed_min', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('speed_n', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('speed_sum', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('sub', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('throttle_max', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('throttle_min', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('throttle_n', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('throttle_sum', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
        ],
        constraints: [
          primaryKey(['session_key', 'car_idx', 'lap', 'sub', 'driver_key'], {
            name: 'telemetry_sample_stats_pkey',
          }),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'sessions',
        column: col('samples_rolled_up_at', 'timestamptz(6)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
