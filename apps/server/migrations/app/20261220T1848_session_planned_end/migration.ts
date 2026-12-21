#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/7d261c22664d0b82b0f57031aa05e37a4185bd24c67f99ec4d76e6510fb822a5/contract';
import startContract from '../../snapshots/7d261c22664d0b82b0f57031aa05e37a4185bd24c67f99ec4d76e6510fb822a5/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/ea5a7d2f33233dd2890b45c260e25c127009a436114ba1a4b5aa0c578bea5397/contract';
import endContract from '../../snapshots/ea5a7d2f33233dd2890b45c260e25c127009a436114ba1a4b5aa0c578bea5397/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'sessions',
        column: col('planned_end_at', 'timestamptz(6)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
