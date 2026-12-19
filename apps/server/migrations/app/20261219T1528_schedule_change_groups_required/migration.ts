#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/2540098fb13671c24b9202ef60c90405e84228125f01dcae4d5a7ec16a2bcf21/contract';
import startContract from '../../snapshots/2540098fb13671c24b9202ef60c90405e84228125f01dcae4d5a7ec16a2bcf21/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d63a6d261e796907b76febe413624b8039b969ef6bf62344d1f37371f02ef001/contract';
import endContract from '../../snapshots/d63a6d261e796907b76febe413624b8039b969ef6bf62344d1f37371f02ef001/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      // Every entry written before change groups existed becomes a group of its own (Docs/Specs/schedule-undo-live.md
      // §1). The group takes the entry's id, so the two match without a lookup; the sequence then moves past them.
      rawSql({
        id: 'data.schedule_changes.groups',
        label: 'Give each existing change log entry a group of its own',
        operationClass: 'data',
        target: {
          id: 'postgres',
          details: { schema: 'public', objectType: 'table', name: 'schedule_change_groups' },
        },
        precheck: [],
        execute: [
          {
            description: 'insert one edit group per entry without a group',
            sql: 'INSERT INTO "public"."schedule_change_groups" ("id", "schedule_id", "user_id", "at", "scope", "action") SELECT "id", "schedule_id", "user_id", "at", "scope", \'edit\' FROM "public"."schedule_changes" WHERE "group_id" IS NULL',
          },
          {
            description: 'point each such entry at its group',
            sql: 'UPDATE "public"."schedule_changes" SET "group_id" = "id" WHERE "group_id" IS NULL',
          },
          {
            description: 'move the group id sequence past the copied ids',
            sql: 'SELECT setval(pg_get_serial_sequence(\'"public"."schedule_change_groups"\', \'id\'), GREATEST((SELECT max("id") FROM "public"."schedule_change_groups"), 1))',
          },
        ],
        postcheck: [
          {
            description: 'verify every entry has a group',
            sql: 'SELECT NOT EXISTS (SELECT 1 AS "one" FROM "public"."schedule_changes" WHERE "group_id" IS NULL) AS "result"',
            params: [],
          },
        ],
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'schedule_changes',
        constraint: 'schedule_changes_undone_by_fkey',
        kind: 'foreignKey',
      }),
      this.dropIndex({
        schema: 'public',
        table: 'schedule_changes',
        index: 'schedule_changes_undone_by_idx_096adb63',
      }),
      this.dropColumn({ schema: 'public', table: 'schedule_changes', column: 'undone_by' }),
      this.setNotNull({ schema: 'public', table: 'schedule_changes', column: 'group_id' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
