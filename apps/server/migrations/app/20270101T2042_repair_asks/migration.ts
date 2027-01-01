#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/3d6bfbacdea7669611e0a1e283a8b8f2b224a7b3eae1ed6193328c130d6de6de/contract';
import endContract from '../../snapshots/3d6bfbacdea7669611e0a1e283a8b8f2b224a7b3eae1ed6193328c130d6de6de/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d362f4840eea3ab6f52a3de39c185d02d1626f36fe4c42ed8608197df745f182/contract';
import startContract from '../../snapshots/d362f4840eea3ab6f52a3de39c185d02d1626f36fe4c42ed8608197df745f182/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('repair_asks', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
