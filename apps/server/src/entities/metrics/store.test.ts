import { expect } from 'chai';
import type { Pool } from 'pg';
import { BUILTIN_SLUGS } from '@iracing-engineer/types';
import { assert, match, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { BUILTINS } from './builtins.js';
import {
  cloneMetric,
  createMetric,
  deleteMetric,
  getMetric,
  listMetrics,
  seedBuiltins,
  updateMetric,
} from './store.js';

// Contract: pg@8.23.1 `pool.query(text, values)` resolving `{ rows }`; SQLSTATE 23505 with `constraint` on a unique
// violation.

const DEFINITION = BUILTINS[0].definition;
const AT = new Date('2026-12-13T12:00:00.000Z');
const JANE = 7;

const row = (o: Record<string, unknown> = {}) => ({
  id: '5',
  name: 'Stint pace',
  description: null,
  definition: DEFINITION,
  builtin: false,
  slug: 'stint_pace',
  user_id: JANE,
  created_at: AT,
  updated_at: AT,
  ...o,
});

const unique = (constraint: string) =>
  Object.assign(new Error('duplicate key'), { code: '23505', constraint });

describe('metrics store', () => {
  let query: SinonStub;
  let pool: Pool;

  beforeEach(() => {
    query = stub().resolves({ rows: [] });
    pool = { query } as unknown as Pool;
  });

  afterEach(() => {
    restore();
  });

  it(`should keep the shared built-in slugs equal to the built-ins' ${TestTypes.UNIT}`, () => {
    expect([...BUILTIN_SLUGS].sort()).to.deep.equal(BUILTINS.map((b) => b.slug).sort());
  });

  describe('listMetrics', () => {
    it(`should list the built-ins and the caller's metrics, built-ins first ${TestTypes.EXTERNAL}`, async () => {
      await listMetrics(pool, JANE);

      assert.calledOnceWithExactly(
        query,
        match(/WHERE user_id IS NULL OR user_id = \$1 ORDER BY user_id NULLS FIRST, name/),
        [JANE],
      );
    });

    it(`should mark the caller's metrics owned and the built-ins not ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [row({ id: '1', builtin: true, user_id: null }), row()] });

      const [builtin, mine] = await listMetrics(pool, JANE);

      expect(builtin).to.include({ id: 1, owned: false, userId: null });
      expect(mine).to.include({
        id: 5,
        owned: true,
        userId: JANE,
        createdAt: '2026-12-13T12:00:00.000Z',
      });
    });
  });

  describe('getMetric', () => {
    it(`should look the metric up among the built-ins and the caller's ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [row()] });

      await getMetric(pool, 5, JANE);

      assert.calledOnceWithExactly(
        query,
        match(/WHERE id = \$1 AND \(user_id IS NULL OR user_id = \$2\)/),
        [5, JANE],
      );
    });

    it(`should throw not_found when no row matches, another user's metric included ${TestTypes.EXTERNAL}`, async () => {
      const err = await getMetric(pool, 9, JANE).catch((e: unknown) => e);

      expect(err).to.include({ code: 'not_found', statusCode: 404 });
    });
  });

  describe('createMetric', () => {
    it(`should insert the trimmed name, description, definition and slug for the owner within the limit ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [row()] });

      await createMetric(
        pool,
        JANE,
        { name: '  Stint pace ', definition: DEFINITION, slug: 'stint_pace' },
        25,
      );

      assert.calledOnceWithExactly(
        query,
        match(/INSERT INTO metrics[\s\S]*count\(\*\)[\s\S]*< \$6/),
        ['Stint pace', null, match.object, 'stint_pace', JANE, 25],
      );
    });

    it(`should derive the slug from the name when none is given ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [row()] });

      await createMetric(pool, JANE, { name: 'Stint pace (valid)', definition: DEFINITION }, 25);

      expect(query.firstCall.args[1][3]).to.equal('stint_pace_valid');
    });

    it(`should refuse with limit when the owner has the most metrics there can be ${TestTypes.EXTERNAL}`, async () => {
      const err = await createMetric(pool, JANE, { name: 'X', definition: DEFINITION }, 25).catch(
        (e: unknown) => e,
      );

      expect(err).to.include({ code: 'limit', statusCode: 409 });
    });

    it(`should reject an invalid definition with field errors and touch nothing ${TestTypes.EXTERNAL}`, async () => {
      const err = await createMetric(
        pool,
        JANE,
        { name: 'Bad', definition: { source: 'nope' } },
        25,
      ).catch((e: unknown) => e);

      expect(err).to.include({ code: 'invalid', statusCode: 400 });
      expect(Object.keys((err as { errors: object }).errors)).to.not.be.empty;
      assert.notCalled(query);
    });

    it(`should reject a built-in's slug ${TestTypes.EXTERNAL}`, async () => {
      const err = await createMetric(
        pool,
        JANE,
        { name: 'Mine', definition: DEFINITION, slug: 'best_lap' },
        25,
      ).catch((e: unknown) => e);

      expect(err).to.deep.include({ code: 'invalid' });
      expect((err as { errors: object }).errors).to.have.property('slug');
      assert.notCalled(query);
    });

    it(`should reject a definition that names a car ${TestTypes.EXTERNAL}`, async () => {
      const def = { ...DEFINITION, filter: { carIdx: 3 } };

      const err = await createMetric(pool, JANE, { name: 'Mine', definition: def }, 25).catch(
        (e: unknown) => e,
      );

      expect((err as { errors: object }).errors).to.have.property('definition.filter.carIdx');
    });

    it(`should report a duplicate name as a conflict on the name ${TestTypes.EXTERNAL}`, async () => {
      query.rejects(unique('metrics_user_name_key'));

      const err = await createMetric(
        pool,
        JANE,
        { name: 'Stint pace', definition: DEFINITION },
        25,
      ).catch((e: unknown) => e);

      expect(err).to.deep.include({ code: 'conflict', errors: { name: 'already used' } });
    });

    it(`should report a duplicate slug as a conflict on the slug ${TestTypes.EXTERNAL}`, async () => {
      query.rejects(unique('metrics_user_slug_key'));

      const err = await createMetric(
        pool,
        JANE,
        { name: 'Stint pace', definition: DEFINITION, slug: 'stint_pace' },
        25,
      ).catch((e: unknown) => e);

      expect(err).to.deep.include({ code: 'conflict', errors: { slug: 'already used' } });
    });
  });

  describe('updateMetric', () => {
    it(`should refuse to edit a built-in ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [row({ builtin: true, user_id: null })] });

      const err = await updateMetric(pool, JANE, 5, { name: 'X', definition: DEFINITION }).catch(
        (e: unknown) => e,
      );

      expect(err).to.include({ code: 'builtin', statusCode: 403 });
    });

    it(`should update the owner's row by id ${TestTypes.EXTERNAL}`, async () => {
      query.onFirstCall().resolves({ rows: [row()] });
      query.onSecondCall().resolves({ rows: [row({ name: 'Renamed' })] });

      const metric = await updateMetric(pool, JANE, 5, {
        name: 'Renamed',
        definition: DEFINITION,
        slug: 'renamed',
      });

      expect(metric.name).to.equal('Renamed');
      assert.calledWith(query.secondCall, match(/UPDATE metrics SET[\s\S]*AND user_id = \$6/), [
        5,
        'Renamed',
        null,
        match.object,
        'renamed',
        JANE,
      ]);
    });
  });

  describe('deleteMetric', () => {
    it(`should refuse to delete a built-in ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [row({ builtin: true, user_id: null })] });

      const err = await deleteMetric(pool, JANE, 5).catch((e: unknown) => e);

      expect(err).to.include({ code: 'builtin' });
    });

    it(`should delete the owner's metric by id ${TestTypes.EXTERNAL}`, async () => {
      query.onFirstCall().resolves({ rows: [row()] });

      await deleteMetric(pool, JANE, 5);

      assert.calledWith(
        query.secondCall,
        match(/DELETE FROM metrics WHERE id = \$1 AND user_id = \$2/),
        [5, JANE],
      );
    });
  });

  describe('cloneMetric', () => {
    it(`should create "<name> (copy)" with "<slug>_copy" for the caller ${TestTypes.EXTERNAL}`, async () => {
      query.onFirstCall().resolves({
        rows: [row({ builtin: true, user_id: null, name: 'Best lap', slug: 'best_lap' })],
      });
      query.onSecondCall().resolves({ rows: [row({ name: 'Best lap (copy)' })] });

      await cloneMetric(pool, JANE, 5, 25);

      const [text, values] = query.secondCall.args;
      expect(text).to.match(/INSERT INTO metrics/);
      expect([values[0], values[3], values[4]]).to.deep.equal([
        'Best lap (copy)',
        'best_lap_copy',
        JANE,
      ]);
    });

    it(`should try "(copy 2)" and "_copy2" when the first copy is taken ${TestTypes.EXTERNAL}`, async () => {
      query.onFirstCall().resolves({ rows: [row()] });
      query.onSecondCall().rejects(unique('metrics_user_slug_key'));
      query.onThirdCall().resolves({ rows: [row({ name: 'Stint pace (copy 2)' })] });

      await cloneMetric(pool, JANE, 5, 25);

      const values = query.thirdCall.args[1];
      expect([values[0], values[3]]).to.deep.equal(['Stint pace (copy 2)', 'stint_pace_copy2']);
    });

    it(`should stop at the limit rather than trying other names ${TestTypes.EXTERNAL}`, async () => {
      query.onFirstCall().resolves({ rows: [row()] });

      const err = await cloneMetric(pool, JANE, 5, 25).catch((e: unknown) => e);

      expect(err).to.include({ code: 'limit' });
      expect(query.callCount).to.equal(2);
    });
  });

  describe('seedBuiltins', () => {
    it(`should upsert every built-in against the built-ins' own name index ${TestTypes.EXTERNAL}`, async () => {
      await seedBuiltins(pool);

      for (const b of BUILTINS) {
        assert.calledWith(query, match(/ON CONFLICT \(name\) WHERE user_id IS NULL/), [
          b.name,
          b.description,
          b.definition,
          b.slug,
        ]);
      }
      expect(query.callCount).to.equal(BUILTINS.length);
    });
  });
});
