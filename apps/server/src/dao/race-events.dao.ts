import { or } from '@prisma/orm-postgres/orm-client';
import type { RowOf } from '../entities/base-dao.js';
import type { Db } from '../prisma/db.js';

type RaceEventsCollection = Db['orm']['public']['RaceEvents'];
export type RaceEventRow = RowOf<RaceEventsCollection>;

/** Resume after this row: rows come in `(ts, id)` order. */
export interface RaceEventCursor {
  ts: Date;
  id: bigint;
}

export interface RaceEventPageQuery {
  sessionKey: string;
  /** Exact event types; together with `prefixes`, a row matches any of them. Both empty: every type. */
  types: string[];
  /** Type prefixes such as `competitor:`. Validated by the caller to hold no LIKE wildcards. */
  prefixes: string[];
  carIdx?: number;
  after?: RaceEventCursor;
  limit: number;
}

/**
 * A session's race events, oldest first, a page at a time (keyset on `(ts, id)`). Not a `BaseDao`: `race_events.id`
 * is a bigint, and nothing here looks rows up by id.
 */
export class RaceEventsDao {
  constructor(private readonly db: Db) {}

  static createInstance(db: Db): RaceEventsDao {
    return new RaceEventsDao(db);
  }

  async page(q: RaceEventPageQuery): Promise<RaceEventRow[]> {
    let rows = this.db.orm.public.RaceEvents.where((e) => e.sessionKey.eq(q.sessionKey));

    if (q.types.length > 0 || q.prefixes.length > 0) {
      rows = rows.where((e) =>
        or(
          ...q.types.map((type) => e.type.eq(type)),
          ...q.prefixes.map((prefix) => e.type.like(`${prefix}%`)),
        ),
      );
    }

    if (q.carIdx !== undefined) {
      const carIdx = q.carIdx;
      rows = rows.where((e) => e.carIdx.eq(carIdx));
    }

    const ordered = rows.orderBy([(e) => e.ts.asc(), (e) => e.id.asc()]);
    const page = q.after ? ordered.cursor({ ts: q.after.ts, id: q.after.id }) : ordered;
    return page.limit(q.limit).all();
  }
}
