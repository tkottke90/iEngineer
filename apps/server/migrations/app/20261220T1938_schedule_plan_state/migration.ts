#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/57285703f8b809c0326ebe8b3f9a842c455bfe6740250d19d8a170e3609bf4f1/contract';
import startContract from '../../snapshots/57285703f8b809c0326ebe8b3f9a842c455bfe6740250d19d8a170e3609bf4f1/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a96e233b9a6e8d6f6d63bbfcb63ab56ee2f1f692f27cdd8d0700008f046fb038/contract';
import endContract from '../../snapshots/a96e233b9a6e8d6f6d63bbfcb63ab56ee2f1f692f27cdd8d0700008f046fb038/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('off_plan_since', 'timestamptz(6)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('plan_state', 'text', {
          notNull: true,
          default: lit('on'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'schedules',
        constraint: 'schedules_plan_state_check',
        expression: sql`(plan_state = ANY (ARRAY['on'::text, 'off'::text]))`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
