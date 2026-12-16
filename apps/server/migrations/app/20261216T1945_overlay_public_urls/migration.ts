#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/7dbcc5be9124f2a04f9d855c6c88bd37c40aa95c4e5819a977df896866ecadbd/contract';
import endContract from '../../snapshots/7dbcc5be9124f2a04f9d855c6c88bd37c40aa95c4e5819a977df896866ecadbd/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a2e6aa7ee17ef42641ea8e60a02b8b4eb3889da7bf101c52c89e260cc2e44971/contract';
import startContract from '../../snapshots/a2e6aa7ee17ef42641ea8e60a02b8b4eb3889da7bf101c52c89e260cc2e44971/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  rawSql,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropConstraint({
        schema: 'public',
        table: 'overlay_styles',
        constraint: 'overlay_styles_slug_key',
      }),
      this.dropConstraint({ schema: 'public', table: 'overlays', constraint: 'overlays_slug_key' }),
      this.createTable({
        schema: 'public',
        table: 'overlay_keys',
        columns: [
          col('created_at', 'timestamptz(6)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
          }),
          col('id', 'BIGSERIAL', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('key', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('overlay_id', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('user_id', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'], { name: 'overlay_keys_pkey' })],
      }),
      this.addColumn({
        schema: 'public',
        table: 'users',
        column: col('groups', 'text[]', {
          notNull: true,
          default: lit([]),
          codecRef: { codecId: 'pg/text@1', many: true },
        }),
      }),
      // public_id is required, but users already exist: add it nullable, fill it from each sub, then require it. The
      // app computes the same value for new users (publicIdOf, src/entities/public-id.ts).
      this.addColumn({
        schema: 'public',
        table: 'users',
        column: col('public_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      rawSql({
        id: 'data.users.public_id',
        label: 'Fill users.public_id from sub',
        operationClass: 'data',
        target: { id: 'postgres', details: { schema: 'public', objectType: 'column', name: 'public_id', table: 'users' } },
        precheck: [],
        execute: [
          {
            description: 'set public_id to the first 16 hex characters of SHA-256(sub)',
            sql: `UPDATE "public"."users" SET "public_id" = substr(encode(sha256(convert_to("sub", 'UTF8')), 'hex'), 1, 16) WHERE "public_id" IS NULL`,
          },
        ],
        postcheck: [
          {
            description: 'verify every user has a public_id',
            sql: 'SELECT NOT EXISTS (SELECT 1 AS "one" FROM "public"."users" WHERE "public_id" IS NULL) AS "result"',
            params: [],
          },
        ],
      }),
      this.setNotNull({ schema: 'public', table: 'users', column: 'public_id' }),
      this.addUnique({
        schema: 'public',
        table: 'overlay_keys',
        constraint: 'overlay_keys_key_key',
        columns: ['key'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'overlay_keys',
        constraint: 'overlay_keys_overlay_user_key',
        columns: ['overlay_id', 'user_id'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'overlay_styles',
        constraint: 'overlay_styles_owner_slug_key',
        columns: ['owner_id', 'slug'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'overlays',
        constraint: 'overlays_owner_slug_key',
        columns: ['owner_id', 'slug'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'users',
        constraint: 'users_groups_elem_not_null_ca5ac2e6',
        expression: sql`array_position("groups", NULL) IS NULL`,
      }),
      this.addUnique({
        schema: 'public',
        table: 'users',
        constraint: 'users_public_id_key',
        columns: ['public_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'overlay_keys',
        index: 'overlay_keys_overlay_id_idx_eaa8810d',
        columns: ['overlay_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'overlay_keys',
        index: 'overlay_keys_user_id_idx_6c952402',
        columns: ['user_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'overlay_keys',
        foreignKey: {
          name: 'overlay_keys_overlay_id_fkey',
          columns: ['overlay_id'],
          references: { schema: 'public', table: 'overlays', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'overlay_keys',
        foreignKey: {
          name: 'overlay_keys_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'users', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
