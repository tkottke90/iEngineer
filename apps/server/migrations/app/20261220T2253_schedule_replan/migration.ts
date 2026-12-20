#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/8158ddadedbcfd439356f92e798c98fe3b925fd1281589f39e74446ead4f330d/contract';
import startContract from '../../snapshots/8158ddadedbcfd439356f92e798c98fe3b925fd1281589f39e74446ead4f330d/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/ee0f57122a7f1766d217152bdcb98bbfe7e57e47fd40f919a3bf76d8485714a3/contract';
import endContract from '../../snapshots/ee0f57122a7f1766d217152bdcb98bbfe7e57e47fd40f919a3bf76d8485714a3/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  // The planner cannot alter a check constraint, so this is written by hand: a group can now be a re-plan applied
  // (Docs/Specs/schedule-replan.md §3), recording which suggestion it was.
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
        expression: sql`(action = ANY (ARRAY['edit'::text, 'undo'::text, 'restore'::text, 'generate'::text, 'replan'::text]))`,
      }),
      this.dropCheckConstraint({
        schema: 'public',
        table: 'schedule_change_groups',
        constraint: 'schedule_change_groups_candidate_check',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'schedule_change_groups',
        constraint: 'schedule_change_groups_candidate_check',
        expression: sql`((candidate IS NULL) OR (candidate = ANY (ARRAY['even'::text, 'warnings'::text, 'preferences'::text, 'keep'::text, 'change_now'::text, 'resolve'::text])))`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
