#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/652055f25f680f7b68144b348a608b95f43ee204bb9d077843e526e3c334290d/contract';
import startContract from '../../snapshots/652055f25f680f7b68144b348a608b95f43ee204bb9d077843e526e3c334290d/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/8158ddadedbcfd439356f92e798c98fe3b925fd1281589f39e74446ead4f330d/contract';
import endContract from '../../snapshots/8158ddadedbcfd439356f92e798c98fe3b925fd1281589f39e74446ead4f330d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('slot_plan', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
