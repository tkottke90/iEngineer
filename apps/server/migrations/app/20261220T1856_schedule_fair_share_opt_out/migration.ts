#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/57285703f8b809c0326ebe8b3f9a842c455bfe6740250d19d8a170e3609bf4f1/contract';
import endContract from '../../snapshots/57285703f8b809c0326ebe8b3f9a842c455bfe6740250d19d8a170e3609bf4f1/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ea5a7d2f33233dd2890b45c260e25c127009a436114ba1a4b5aa0c578bea5397/contract';
import startContract from '../../snapshots/ea5a7d2f33233dd2890b45c260e25c127009a436114ba1a4b5aa0c578bea5397/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'schedule_members',
        column: col('fair_share_opt_out', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
