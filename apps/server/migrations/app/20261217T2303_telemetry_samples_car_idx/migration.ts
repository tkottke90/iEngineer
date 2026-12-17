#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/0663e14e59cefa8bf26d8c6ac3b42cae0d3c681df3ba4d63c0e0692c73c73ce3/contract';
import endContract from '../../snapshots/0663e14e59cefa8bf26d8c6ac3b42cae0d3c681df3ba4d63c0e0692c73c73ce3/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c84c7e95087568e3e397939bacf9ef837562f4206d8295b65629d840c48e4ca9/contract';
import startContract from '../../snapshots/c84c7e95087568e3e397939bacf9ef837562f4206d8295b65629d840c48e4ca9/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, rawSql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropConstraint({
        schema: 'public',
        table: 'telemetry_samples',
        constraint: 'telemetry_samples_pkey',
        kind: 'primaryKey',
      }),
      this.addColumn({
        schema: 'public',
        table: 'telemetry_samples',
        column: col('car_idx', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      // Samples were one per session before per-car analysis: their car is not recorded, so -1 marks them, as for
      // laps written before multi-driver tracking (Docs/Specs/per-car-analysis.md §2).
      rawSql({
        id: 'data.telemetry_samples.car_idx',
        label: 'Mark existing telemetry samples as from no known car',
        operationClass: 'data',
        target: {
          id: 'postgres',
          details: { schema: 'public', objectType: 'column', name: 'car_idx', table: 'telemetry_samples' },
        },
        precheck: [],
        execute: [
          {
            description: 'set car_idx to -1 on every existing sample',
            sql: 'UPDATE "public"."telemetry_samples" SET "car_idx" = -1 WHERE "car_idx" IS NULL',
          },
        ],
        postcheck: [
          {
            description: 'verify every sample has a car_idx',
            sql: 'SELECT NOT EXISTS (SELECT 1 AS "one" FROM "public"."telemetry_samples" WHERE "car_idx" IS NULL) AS "result"',
            params: [],
          },
        ],
      }),
      this.setNotNull({ schema: 'public', table: 'telemetry_samples', column: 'car_idx' }),
      this.addPrimaryKey({
        schema: 'public',
        table: 'telemetry_samples',
        constraint: 'telemetry_samples_pkey',
        columns: ['session_key', 'car_idx', 'ts'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
