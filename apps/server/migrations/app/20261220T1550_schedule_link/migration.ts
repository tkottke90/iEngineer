#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2871bab7d91f15fbef0fb71105a9d031fbd08aea2dfaf0a485308b9dd92d1b79/contract';
import endContract from '../../snapshots/2871bab7d91f15fbef0fb71105a9d031fbd08aea2dfaf0a485308b9dd92d1b79/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/84f0aa3f42fb39877ec4ccd7d6964ec6a4497c36ce32b00b5df7e819e1fe62e4/contract';
import startContract from '../../snapshots/84f0aa3f42fb39877ec4ccd7d6964ec6a4497c36ce32b00b5df7e819e1fe62e4/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  // Written by hand because the planner cannot alter a check constraint: a schedule can be linked to its session, and
  // its members are bound to that session by a new source (Docs/Specs/schedule-session-link.md §2).
  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('link_state', 'text', {
          notNull: true,
          default: lit('none'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('session_base', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('car_idx', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'schedules',
        column: col('linked_at', 'timestamptz(6)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 6 } },
        }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'schedules',
        constraint: 'schedules_link_state_check',
        expression: sql`(link_state = ANY (ARRAY['none'::text, 'armed'::text, 'linked'::text]))`,
      }),
      this.createIndex({
        schema: 'public',
        table: 'schedules',
        index: 'schedules_session_base_idx',
        columns: ['session_base'],
      }),
      this.dropCheckConstraint({
        schema: 'public',
        table: 'user_sessions',
        constraint: 'user_sessions_source_check',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'user_sessions',
        constraint: 'user_sessions_source_check',
        expression: sql`(source = ANY (ARRAY['client'::text, 'iracing_id'::text, 'schedule'::text]))`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
