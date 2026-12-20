#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/15b50ba739da65c305be4c7c2ecad5afc5fcc53e7fca6e9fe3cfa4ca6bb2d8cb/contract';
import startContract from '../../snapshots/15b50ba739da65c305be4c7c2ecad5afc5fcc53e7fca6e9fe3cfa4ca6bb2d8cb/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/652055f25f680f7b68144b348a608b95f43ee204bb9d077843e526e3c334290d/contract';
import endContract from '../../snapshots/652055f25f680f7b68144b348a608b95f43ee204bb9d077843e526e3c334290d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'schedule_pins',
        columns: [
          col('at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('schedule_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('slot_no', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('user_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['schedule_id', 'slot_no'], { name: 'schedule_pins_pkey' })],
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedule_pins',
        index: 'schedule_pins_user_id_idx_6c952402',
        columns: ['user_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_pins',
        foreignKey: {
          name: 'schedule_pins_schedule_id_fkey',
          columns: ['schedule_id'],
          references: { schema: 'public', table: 'schedules', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'schedule_pins',
        foreignKey: {
          name: 'schedule_pins_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'setNull',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
