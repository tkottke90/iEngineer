#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/1a653da6dd000b180ec34d8181c9ac4b5497a18db76ebd3d93827f6328abdb1f/contract';
import startContract from '../../snapshots/1a653da6dd000b180ec34d8181c9ac4b5497a18db76ebd3d93827f6328abdb1f/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d362f4840eea3ab6f52a3de39c185d02d1626f36fe4c42ed8608197df745f182/contract';
import endContract from '../../snapshots/d362f4840eea3ab6f52a3de39c185d02d1626f36fe4c42ed8608197df745f182/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('announced', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
