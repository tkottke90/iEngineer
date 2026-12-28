#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/97c76512c8eb8fa0e51671fbb792d0db7589e64661d9f72e9742f115fac20610/contract';
import startContract from '../../snapshots/97c76512c8eb8fa0e51671fbb792d0db7589e64661d9f72e9742f115fac20610/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/b33317876444609ea5ae47df15b57238e145713ad812cb4037d8a064c8f75cc6/contract';
import endContract from '../../snapshots/b33317876444609ea5ae47df15b57238e145713ad812cb4037d8a064c8f75cc6/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'fuel_settings',
        column: col('lap_time', 'float8', { codecRef: { codecId: 'pg/float8@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
