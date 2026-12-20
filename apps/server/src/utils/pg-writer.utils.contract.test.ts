/**
 * Drift guard: the writer's raw SQL names tables and columns that the Prisma contract owns. This runs the writer and
 * the retention job against a recording pool, extracts every table and column their SQL uses, and checks each against
 * `src/prisma/contract.json`, so a schema change cannot silently break persistence.
 */
import { expect } from 'chai';
import type { Pool } from 'pg';
import contractJson from '../prisma/contract.json' with { type: 'json' };
import { applyRetention, createPgWriter } from './pg-writer.utils.js';
import type { PersistRecord } from '../types/persist-records.js';
import { TestTypes } from '../../test/helpers/test-types.js';

interface ContractTable {
  columns: Record<string, unknown>;
  primaryKey?: { columns: string[] };
  uniques: { columns: string[] }[];
}

const tables = contractJson.storage.namespaces.public.entries.table as unknown as Record<
  string,
  ContractTable
>;

/** One record of every kind, so every statement the writer can build is captured. */
const EVERY_KIND = [
  {
    kind: 'session_start',
    sessionKey: 'k',
    startedAt: 1,
    subSessionId: 1,
    sessionId: 1,
    sessionNum: 0,
    trackName: null,
    carName: null,
    sessionType: null,
  },
  { kind: 'session_end', sessionKey: 'k', endedAt: 2 },
  { kind: 'session_planned_end', sessionKey: 'k', plannedEndAt: 3 },
  { kind: 'lap', record: { sessionKey: 'k', carIdx: 0, lap: 1, completedAt: 1 } },
  { kind: 'pit_stop', record: { sessionKey: 'k', carIdx: 0, enteredAt: 1, exitedAt: 2 } },
  { kind: 'occupancy', sessionKey: 'k', carIdx: 0, startedAt: 1, endedAt: null },
  { kind: 'stint', sessionKey: 'k', carIdx: 0, stintNo: 1, startedAt: 1, endedAt: null },
  { kind: 'incident', sessionKey: 'k', carIdx: 0, ts: 1, source: 'driver' },
  { kind: 'session_car', sessionKey: 'k', carIdx: 0 },
  { kind: 'race_event', sessionKey: 'k', ts: 1, type: 'session:flag_yellow', payload: {} },
  { kind: 'user_session', sessionKey: 'k', userId: 7, source: 'client', carIdx: 0 },
  { kind: 'sample', sample: { sessionKey: 'k', carIdx: 0, ts: 1 } },
  { kind: 'car_sample', sample: { sessionKey: 'k', carIdx: 0, ts: 1 } },
] as unknown as PersistRecord[];

async function captureSql(): Promise<string[]> {
  const statements: string[] = [];
  const record = async (text: string) => {
    statements.push(text.replace(/\s+/g, ' ').trim());
    return { rowCount: 0, rows: [] };
  };
  const pool = {
    connect: async () => ({ query: record, release: () => {} }),
    query: record,
  } as unknown as Pool;

  await createPgWriter(pool)(EVERY_KIND);
  await applyRetention(pool, 30);

  return statements.filter((s) => !['BEGIN', 'COMMIT'].includes(s));
}

const list = (cols: string) => cols.split(',').map((c) => c.trim());

/** Every table → columns reference, and every ON CONFLICT target, in the captured SQL. */
function extract(statements: string[]) {
  const used = new Map<string, Set<string>>();
  const conflictTargets: { table: string; columns: string[] }[] = [];
  const use = (table: string, columns: string[]) => {
    const set = used.get(table) ?? new Set<string>();
    columns.forEach((c) => set.add(c));
    used.set(table, set);
  };

  for (const sql of statements) {
    const insert = /^INSERT INTO (\w+) \(([^)]+)\)/.exec(sql);
    const update = /^UPDATE (\w+) SET (.+?) WHERE (\w+) =/.exec(sql);
    const del = /^DELETE FROM (\w+) WHERE (\w+) /.exec(sql);

    if (insert) {
      const table = insert[1];
      use(table, list(insert[2]));
      const conflict = /ON CONFLICT \(([^)]+)\)/.exec(sql);
      if (conflict) {
        use(table, list(conflict[1]));
        conflictTargets.push({ table, columns: list(conflict[1]) });
      }
      const set = /DO UPDATE SET (.+)$/.exec(sql);
      if (set)
        use(
          table,
          [...set[1].matchAll(/(\w+) = /g)].map((m) => m[1]),
        );
    } else if (update) {
      use(update[1], [...update[2].matchAll(/(\w+) = /g)].map((m) => m[1]).concat(update[3]));
    } else if (del) {
      use(del[1], [del[2]]);
    } else {
      throw new Error(`unrecognised statement: ${sql}`);
    }
  }

  return { used, conflictTargets };
}

const { used, conflictTargets } = extract(await captureSql());

describe('pg-writer SQL against the Prisma contract', () => {
  it(`should extract every table the writer and retention job touch ${TestTypes.UNIT}`, () => {
    expect([...used.keys()].sort()).to.deep.equal([
      'car_incidents',
      'car_occupancy',
      'car_samples',
      'laps',
      'pit_stops',
      'race_events',
      'session_cars',
      'sessions',
      'stints',
      'telemetry_samples',
      'user_sessions',
    ]);
  });

  for (const [table, columns] of used) {
    it(`should find table ${table} in the contract ${TestTypes.UNIT}`, () => {
      expect(tables, `table ${table}`).to.have.property(table);
    });

    it(`should find every ${table} column the writer uses in the contract ${TestTypes.UNIT}`, () => {
      const missing = [...columns].filter((c) => !(c in (tables[table]?.columns ?? {})));

      expect(missing, `${table} columns missing from contract.json`).to.deep.equal([]);
    });
  }

  for (const { table, columns } of conflictTargets) {
    it(`should back ON CONFLICT (${columns.join(', ')}) on ${table} with a primary key or unique constraint ${TestTypes.UNIT}`, () => {
      const keys = [
        tables[table]?.primaryKey?.columns ?? [],
        ...(tables[table]?.uniques ?? []).map((u) => u.columns),
      ];
      const backed = keys.some(
        (k) => k.length === columns.length && k.every((c) => columns.includes(c)),
      );

      expect(backed, `${table} keys: ${JSON.stringify(keys)}`).to.equal(true);
    });
  }
});
