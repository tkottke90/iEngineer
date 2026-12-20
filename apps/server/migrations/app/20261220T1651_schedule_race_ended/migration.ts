#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/2871bab7d91f15fbef0fb71105a9d031fbd08aea2dfaf0a485308b9dd92d1b79/contract';
import startContract from '../../snapshots/2871bab7d91f15fbef0fb71105a9d031fbd08aea2dfaf0a485308b9dd92d1b79/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/b0e144582fa06d7e2ede688d60179f8636d44826702b4c35f4be300d41f97aae/contract';
import endContract from '../../snapshots/b0e144582fa06d7e2ede688d60179f8636d44826702b4c35f4be300d41f97aae/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('race_ended_at', 'timestamptz(6)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
