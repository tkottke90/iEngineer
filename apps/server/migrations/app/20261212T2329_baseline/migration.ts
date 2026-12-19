#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/f755e7e01f4f1ee963db2d05bdc5ac4d052dcf31d56c3b2cb983ce167300c308/contract';
import endContract from '../../snapshots/f755e7e01f4f1ee963db2d05bdc5ac4d052dcf31d56c3b2cb983ce167300c308/contract.json' with { type: 'json' };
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

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createSchema({ schema: 'public' }),
      this.createTable({
        schema: 'public',
        table: '_migrations',
        columns: [
          col('applied_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('filename', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['filename'], { name: '_migrations_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'car_incidents',
        columns: [
          col('car_idx', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('delta', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('driver_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('lap', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('source', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('ts', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
        ],
        constraints: [
          primaryKey(['session_key', 'car_idx', 'ts', 'source'], { name: 'car_incidents_pkey' }),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'car_occupancy',
        columns: [
          col('car_idx', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('driver_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('driver_name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('ended_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('mid_stint', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('started_at', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
        ],
        constraints: [
          primaryKey(['session_key', 'car_idx', 'started_at'], { name: 'car_occupancy_pkey' }),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'car_samples',
        columns: [
          col('car_idx', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('class_position', 'int2', { codecRef: { codecId: 'pg/int2@1' } }),
          col('driver_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('gap_to_leader', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('lap', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('lap_dist_pct', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('on_pit_road', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
          col('position', 'int2', { codecRef: { codecId: 'pg/int2@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('track_surface', 'int2', { codecRef: { codecId: 'pg/int2@1' } }),
          col('ts', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
        ],
        constraints: [primaryKey(['session_key', 'car_idx', 'ts'], { name: 'car_samples_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'laps',
        columns: [
          col('car_idx', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('completed_at', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('driver_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('exclusions', 'text[]', {
            notNull: true,
            default: lit([]),
            codecRef: { codecId: 'pg/text@1', many: true },
          }),
          col('fuel_end', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('fuel_start', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('fuel_used', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('lap', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('lap_time', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('valid_for_fuel', 'bool', { notNull: true, codecRef: { codecId: 'pg/bool@1' } }),
          col('valid_for_pace', 'bool', { notNull: true, codecRef: { codecId: 'pg/bool@1' } }),
        ],
        constraints: [primaryKey(['session_key', 'car_idx', 'lap'], { name: 'laps_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'metrics',
        columns: [
          col('builtin', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('definition', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('description', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('exposed', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('id', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('slug', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updated_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'metrics_pkey' }),
          checkExpression(
            'metrics_slug_format',
            sql`((slug IS NULL) OR (slug ~ '^[a-z][a-z0-9_]{0,39}$'::text))`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'overlay_files',
        columns: [
          col('content', 'bytea', { notNull: true, codecRef: { codecId: 'pg/bytea@1' } }),
          col('content_type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('etag', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('overlay_id', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('path', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('size', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('updated_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
        ],
        constraints: [
          primaryKey(['overlay_id', 'path'], { name: 'overlay_files_pkey' }),
          checkExpression(
            'overlay_files_path_check',
            sql`(path ~ '^[A-Za-z0-9-][A-Za-z0-9._-]*(/[A-Za-z0-9-][A-Za-z0-9._-]*)*$'::text)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'overlay_style_files',
        columns: [
          col('content', 'bytea', { notNull: true, codecRef: { codecId: 'pg/bytea@1' } }),
          col('content_type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('etag', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('path', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('size', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('style_id', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('updated_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
        ],
        constraints: [
          primaryKey(['style_id', 'path'], { name: 'overlay_style_files_pkey' }),
          checkExpression(
            'overlay_style_files_path_check',
            sql`(path ~ '^[A-Za-z0-9-][A-Za-z0-9._-]*(/[A-Za-z0-9-][A-Za-z0-9._-]*)*$'::text)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'overlay_styles',
        columns: [
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('id', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('slug', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updated_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'overlay_styles_pkey' }),
          checkExpression(
            'overlay_styles_slug_check',
            sql`(slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'::text)`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'overlays',
        columns: [
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('height', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('id', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('live', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('poll_ms', 'int4', {
            notNull: true,
            default: lit(1000),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('slug', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('style_id', 'int8', { codecRef: { codecId: 'pg/int8@1' } }),
          col('updated_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('width', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id'], { name: 'overlays_pkey' }),
          checkExpression('overlays_height_check', sql`((height >= 1) AND (height <= 4320))`),
          checkExpression('overlays_poll_ms_check', sql`(poll_ms >= 250)`),
          checkExpression('overlays_slug_check', sql`(slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'::text)`),
          checkExpression('overlays_width_check', sql`((width >= 1) AND (width <= 7680))`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'pit_stops',
        columns: [
          col('car_idx', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('driver_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('duration_s', 'float4', { notNull: true, codecRef: { codecId: 'pg/float4@1' } }),
          col('entered_at', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('exited_at', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('fuel_added', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('fuel_after', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('fuel_before', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('id', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('lap', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('opt_repair_left_at_entry', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('repair_left_at_entry', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('serviced', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'], { name: 'pit_stops_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'session_cars',
        columns: [
          col('car_class_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('car_class_name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('car_idx', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('car_number', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('team_name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['session_key', 'car_idx'], { name: 'session_cars_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'sessions',
        columns: [
          col('car_name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('ended_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('session_id', 'int8', { codecRef: { codecId: 'pg/int8@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('session_num', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('session_type', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('started_at', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('sub_session_id', 'int8', { codecRef: { codecId: 'pg/int8@1' } }),
          col('track_name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['session_key'], { name: 'sessions_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'stints',
        columns: [
          col('car_idx', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('closed_reason', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('driver_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('end_lap', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('ended_at', 'timestamptz(6)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('laps', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('start_lap', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('started_at', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('stint_no', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['session_key', 'car_idx', 'stint_no'], { name: 'stints_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'telemetry_samples',
        columns: [
          col('brake', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('driver_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('fuel_level', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('gear', 'int2', { codecRef: { codecId: 'pg/int2@1' } }),
          col('lap', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('lap_dist_pct', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('on_pit_road', 'bool', { codecRef: { codecId: 'pg/bool@1' } }),
          col('rpm', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('session_time', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
          col('speed', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('throttle', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('ts', 'timestamptz(6)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
        ],
        constraints: [primaryKey(['session_key', 'ts'], { name: 'telemetry_samples_pkey' })],
      }),
      this.createTable({
        schema: 'public',
        table: 'users',
        columns: [
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('displayName', 'text', {
            notNull: true,
            default: lit(''),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('iracing_id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sub', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updated_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'metrics',
        constraint: 'metrics_name_key',
        columns: ['name'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'overlay_styles',
        constraint: 'overlay_styles_slug_key',
        columns: ['slug'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'overlays',
        constraint: 'overlays_slug_key',
        columns: ['slug'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'pit_stops',
        constraint: 'pit_stops_session_key_car_idx_entered_at_key',
        columns: ['session_key', 'car_idx', 'entered_at'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'users',
        constraint: 'users_iracing_id_key',
        columns: ['iracing_id'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'users',
        constraint: 'users_sub_key',
        columns: ['sub'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'car_samples',
        index: 'car_samples_ts_brin',
        columns: ['ts'],
        extras: { type: 'brin' },
      }),
      this.createIndex({
        schema: 'public',
        table: 'metrics',
        index: 'metrics_slug_key',
        columns: ['slug'],
        extras: { where: sql`(slug IS NOT NULL)`, unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'pit_stops',
        index: 'pit_stops_session_idx',
        columns: ['session_key'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'sessions',
        index: 'sessions_started_at_idx',
        columns: ['started_at'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'telemetry_samples',
        index: 'telemetry_samples_ts_brin',
        columns: ['ts'],
        extras: { type: 'brin' },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'overlay_files',
        foreignKey: {
          name: 'overlay_files_overlay_id_fkey',
          columns: ['overlay_id'],
          references: { schema: 'public', table: 'overlays', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'overlay_style_files',
        foreignKey: {
          name: 'overlay_style_files_style_id_fkey',
          columns: ['style_id'],
          references: { schema: 'public', table: 'overlay_styles', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'overlays',
        foreignKey: {
          name: 'overlays_style_id_fkey',
          columns: ['style_id'],
          references: { schema: 'public', table: 'overlay_styles', columns: ['id'] },
          onDelete: 'restrict',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
