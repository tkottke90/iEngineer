#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/33a1e6bbeac4468c6d53dc7a41820c193b517cb763d7519ba447b6937b899286/contract';
import startContract from '../../snapshots/33a1e6bbeac4468c6d53dc7a41820c193b517cb763d7519ba447b6937b899286/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/bb6bdb6a6a53ec85edebde3102221499d469781b5028f28c62ce0015e7b0f352/contract';
import endContract from '../../snapshots/bb6bdb6a6a53ec85edebde3102221499d469781b5028f28c62ce0015e7b0f352/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  // The planner cannot alter a check constraint, so the scope check is widened by hand: a member's own settings
  // (availability, preferences, alert lead) get their own scope (Docs/Specs/schedule-signup.md §1).
  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'schedule_changes',
        constraint: 'schedule_changes_scope_check',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'schedule_changes',
        constraint: 'schedule_changes_scope_check',
        expression: sql`(scope = ANY (ARRAY['setup'::text, 'plan'::text, 'member'::text]))`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
