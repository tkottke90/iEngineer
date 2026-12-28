#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/1588950f814ce4d80e7766665918e20b1a6b5c6f8bff79418853cb7627452702/contract';
import endContract from '../../snapshots/1588950f814ce4d80e7766665918e20b1a6b5c6f8bff79418853cb7627452702/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/b33317876444609ea5ae47df15b57238e145713ad812cb4037d8a064c8f75cc6/contract';
import startContract from '../../snapshots/b33317876444609ea5ae47df15b57238e145713ad812cb4037d8a064c8f75cc6/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'stop_marks',
        columns: [
          col('car_idx', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('lap', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('litres', 'float4', { codecRef: { codecId: 'pg/float4@1' } }),
          col('mark', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updated_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('updated_by', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['session_key', 'car_idx', 'lap'], { name: 'stop_marks_pkey' })],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
