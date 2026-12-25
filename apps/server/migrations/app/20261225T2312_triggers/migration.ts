#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/1baf40bfa4acd16eb9407400849871ae4b56a03b60f9bc11a5d3b514b8405a3c/contract';
import startContract from '../../snapshots/1baf40bfa4acd16eb9407400849871ae4b56a03b60f9bc11a5d3b514b8405a3c/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/97c76512c8eb8fa0e51671fbb792d0db7589e64661d9f72e9742f115fac20610/contract';
import endContract from '../../snapshots/97c76512c8eb8fa0e51671fbb792d0db7589e64661d9f72e9742f115fac20610/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'trigger_rules',
        columns: [
          col('condition', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('enabled', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('mode', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('position', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('shot_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'], { name: 'trigger_rules_pkey' })],
      }),
      this.addColumn({
        schema: 'public',
        table: 'shot_computers',
        column: col('scene_delay_ms', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'trigger_rules',
        index: 'trigger_rules_user_id_idx',
        columns: ['user_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'trigger_rules',
        foreignKey: {
          name: 'trigger_rules_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
