import type { Db } from '../prisma/db.js';

type Collections = Db['orm']['public'];
type AnyCollection = Collections[keyof Collections];

// Entity types come from the Prisma collection, so they always match the contract. Each one reads them off a
// non-generic overload: `create` and `where` only have overloads with a generic `this`, which TypeScript cannot infer
// from here.
export type RowOf<C extends AnyCollection> = NonNullable<Awaited<ReturnType<C['first']>>>;
export type CreateOf<C extends AnyCollection> = Parameters<C['createAll']>[0][number];
export type UpdateOf<C extends AnyCollection> = Exclude<
  Parameters<C['updateAll']>[0],
  (...args: never[]) => unknown
>;

/** A collection whose rows have the numeric `id` that BaseDao's CRUD methods look rows up by. */
type IdCollection = {
  [K in keyof Collections]: RowOf<Collections[K]> extends { id: number } ? Collections[K] : never;
}[keyof Collections];

// TypeScript cannot resolve Prisma's overloaded methods on a generic collection type, so BaseDao calls through this
// untyped view. The public method signatures carry the exact types.
interface UntypedCollection {
  all(): PromiseLike<unknown[]>;
  first(filter: { id: number }): Promise<unknown>;
  create(data: unknown): Promise<unknown>;
  where(filter: { id: number }): {
    update(data: unknown): Promise<unknown>;
    delete(): Promise<unknown>;
  };
}

/** CRUD by `id` over one Prisma collection. Subclasses add model-specific queries using `this.collection` or `this.db`. */
export abstract class BaseDao<C extends IdCollection> {
  constructor(protected readonly db: Db) {}

  static createInstance<T>(this: new (db: Db) => T, db: Db): T {
    return new this(db);
  }

  protected abstract get collection(): C;

  private get untyped(): UntypedCollection {
    return this.collection as unknown as UntypedCollection;
  }

  async findAll(): Promise<RowOf<C>[]> {
    return (await this.untyped.all()) as RowOf<C>[];
  }

  async findById(id: number): Promise<RowOf<C> | null> {
    return (await this.untyped.first({ id })) as RowOf<C> | null;
  }

  async create(data: CreateOf<C>): Promise<RowOf<C>> {
    return (await this.untyped.create(data)) as RowOf<C>;
  }

  /** Resolves to null when no row has this id. */
  async update(id: number, data: UpdateOf<C>): Promise<RowOf<C> | null> {
    return (await this.untyped.where({ id }).update(data)) as RowOf<C> | null;
  }

  /** Resolves to the deleted row, or null when no row has this id. */
  async delete(id: number): Promise<RowOf<C> | null> {
    return (await this.untyped.where({ id }).delete()) as RowOf<C> | null;
  }
}
