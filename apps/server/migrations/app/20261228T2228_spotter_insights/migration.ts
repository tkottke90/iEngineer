#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/530b8bf9a743bcadb913429dad6e1a26a100316b9ffcaa06952ad8dffe607719/contract';
import endContract from '../../snapshots/530b8bf9a743bcadb913429dad6e1a26a100316b9ffcaa06952ad8dffe607719/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/92faf606f2569775ac5dfb4127b456fb73aae2b395fb2771fae1c0f1174554fb/contract';
import startContract from '../../snapshots/92faf606f2569775ac5dfb4127b456fb73aae2b395fb2771fae1c0f1174554fb/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'session_incident_limits',
        columns: [
          col('dq_at', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('every_n', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('first_at', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('session_key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['session_key'], { name: 'session_incident_limits_pkey' })],
      }),
      this.addColumn({
        schema: 'public',
        table: 'session_cars',
        column: col('start_class_position', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'session_cars',
        column: col('start_lap', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'session_incident_limits',
        foreignKey: {
          name: 'session_incident_limits_session_key_fkey',
          columns: ['session_key'],
          references: { schema: 'public', table: 'sessions', columns: ['session_key'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
