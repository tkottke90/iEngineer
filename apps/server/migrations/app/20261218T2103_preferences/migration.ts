#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/a627d08f2c5a3649d511d7c87dafcd3c665b6ff91a321459a8a813895fa8521e/contract';
import endContract from '../../snapshots/a627d08f2c5a3649d511d7c87dafcd3c665b6ff91a321459a8a813895fa8521e/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/e4ceda377b6965a03204660c12cadef4b4db7183b9e4fe0f25cd45561294758d/contract';
import startContract from '../../snapshots/e4ceda377b6965a03204660c12cadef4b4db7183b9e4fe0f25cd45561294758d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'clients',
        column: col('last_seen_at', 'timestamptz(6)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'users',
        column: col('chosen_name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'users',
        column: col('preferences', 'jsonb', {
          notNull: true,
          default: lit({}),
          codecRef: { codecId: 'pg/jsonb@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
