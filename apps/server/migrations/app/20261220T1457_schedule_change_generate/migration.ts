#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/84f0aa3f42fb39877ec4ccd7d6964ec6a4497c36ce32b00b5df7e819e1fe62e4/contract';
import endContract from '../../snapshots/84f0aa3f42fb39877ec4ccd7d6964ec6a4497c36ce32b00b5df7e819e1fe62e4/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/d63a6d261e796907b76febe413624b8039b969ef6bf62344d1f37371f02ef001/contract';
import startContract from '../../snapshots/d63a6d261e796907b76febe413624b8039b969ef6bf62344d1f37371f02ef001/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  // The planner cannot alter a check constraint, so this is written by hand: a group can now be a generated plan
  // applied, and records which candidate it was (Docs/Specs/schedule-generate.md §2). Old rows keep a null candidate.
  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'schedule_change_groups',
        constraint: 'schedule_change_groups_action_check',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'schedule_change_groups',
        constraint: 'schedule_change_groups_action_check',
        expression: sql`(action = ANY (ARRAY['edit'::text, 'undo'::text, 'restore'::text, 'generate'::text]))`,
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedule_change_groups',
        column: col('candidate', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'schedule_change_groups',
        constraint: 'schedule_change_groups_candidate_check',
        expression: sql`((candidate IS NULL) OR (candidate = ANY (ARRAY['even'::text, 'warnings'::text, 'preferences'::text])))`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
