#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/15b50ba739da65c305be4c7c2ecad5afc5fcc53e7fca6e9fe3cfa4ca6bb2d8cb/contract';
import endContract from '../../snapshots/15b50ba739da65c305be4c7c2ecad5afc5fcc53e7fca6e9fe3cfa4ca6bb2d8cb/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a96e233b9a6e8d6f6d63bbfcb63ab56ee2f1f692f27cdd8d0700008f046fb038/contract';
import startContract from '../../snapshots/a96e233b9a6e8d6f6d63bbfcb63ab56ee2f1f692f27cdd8d0700008f046fb038/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('locked_through', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
