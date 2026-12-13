import { expect } from 'chai';
import type { Pool } from 'pg';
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

const row = (o: Record<string, unknown> = {}) => ({
  id: '5',
  name: 'Stint pace',
  description: null,
  definition: DEFINITION,
  builtin: false,
  exposed: false,
  slug: null,
  created_at: AT,
  updated_at: AT,
  ...o,
});

const unique = (constraint: string) => Object.assign(new Error('duplicate key'), { code: '23505', constraint });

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

  describe('listMetrics', () => {
    it(`should list built-ins first, then by name ${TestTypes.EXTERNAL}`, async () => {
      await listMetrics(pool);

      assert.calledOnceWithExactly(query, match(/ORDER BY builtin DESC, name/));
    });

    it(`should map rows to MetricRows with numeric ids and ISO dates ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [row()] });

      const [metric] = await listMetrics(pool);

      expect(metric).to.include({ id: 5, name: 'Stint pace', createdAt: '2026-12-13T12:00:00.000Z' });
    });
  });

  describe('getMetric', () => {
    it(`should look the metric up by id ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [row()] });

      await getMetric(pool, 5);

      assert.calledOnceWithExactly(query, match(/WHERE id = \$1/), [5]);
    });

    it(`should throw not_found when no row matches ${TestTypes.EXTERNAL}`, async () => {
      const err = await getMetric(pool, 9).catch((e: unknown) => e);

      expect(err).to.include({ code: 'not_found', statusCode: 404 });
    });
  });

  describe('createMetric', () => {
    it(`should insert the trimmed name, description, definition and exposure ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [row()] });

      await createMetric(pool, { name: '  Stint pace ', definition: DEFINITION });

      assert.calledOnceWithExactly(query, match(/INSERT INTO metrics/), [
        'Stint pace',
        null,
        match.object,
        false,
        null,
      ]);
    });

    it(`should reject an invalid definition with field errors and touch nothing ${TestTypes.EXTERNAL}`, async () => {
      const err = await createMetric(pool, { name: 'Bad', definition: { source: 'nope' } }).catch((e: unknown) => e);

      expect(err).to.include({ code: 'invalid', statusCode: 400 });
      expect(Object.keys((err as { errors: object }).errors)).to.not.be.empty;
      assert.notCalled(query);
    });

    it(`should report a duplicate name as a conflict on the name ${TestTypes.EXTERNAL}`, async () => {
      query.rejects(unique('metrics_name_key'));

      const err = await createMetric(pool, { name: 'Stint pace', definition: DEFINITION }).catch((e: unknown) => e);

      expect(err).to.deep.include({ code: 'conflict', errors: { name: 'already used' } });
    });

    it(`should report a duplicate slug as a conflict on the slug ${TestTypes.EXTERNAL}`, async () => {
      query.rejects(unique('metrics_slug_key'));

      const err = await createMetric(pool, {
        name: 'Stint pace',
        definition: DEFINITION,
        exposed: true,
        slug: 'stint_pace',
      }).catch((e: unknown) => e);

      expect(err).to.deep.include({ code: 'conflict', errors: { slug: 'already used' } });
    });
  });

  describe('updateMetric', () => {
    it(`should refuse to edit a built-in ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [row({ builtin: true })] });

      const err = await updateMetric(pool, 5, { name: 'X', definition: DEFINITION }).catch((e: unknown) => e);

      expect(err).to.include({ code: 'builtin', statusCode: 403 });
    });

    it(`should update the row by id ${TestTypes.EXTERNAL}`, async () => {
      query.onFirstCall().resolves({ rows: [row()] });
      query.onSecondCall().resolves({ rows: [row({ name: 'Renamed' })] });

      const metric = await updateMetric(pool, 5, { name: 'Renamed', definition: DEFINITION });

      expect(metric.name).to.equal('Renamed');
      assert.calledWith(query.secondCall, match(/UPDATE metrics SET/), match.array.startsWith([5, 'Renamed']));
    });
  });

  describe('deleteMetric', () => {
    it(`should refuse to delete a built-in ${TestTypes.EXTERNAL}`, async () => {
      query.resolves({ rows: [row({ builtin: true })] });

      const err = await deleteMetric(pool, 5).catch((e: unknown) => e);

      expect(err).to.include({ code: 'builtin' });
    });

    it(`should delete a user metric by id ${TestTypes.EXTERNAL}`, async () => {
      query.onFirstCall().resolves({ rows: [row()] });

      await deleteMetric(pool, 5);

      assert.calledWith(query.secondCall, match(/DELETE FROM metrics/), [5]);
    });
  });

  describe('cloneMetric', () => {
    it(`should create "<name> copy" ${TestTypes.EXTERNAL}`, async () => {
      query.onFirstCall().resolves({ rows: [row()] });
      query.onSecondCall().resolves({ rows: [row({ name: 'Stint pace copy' })] });

      await cloneMetric(pool, 5);

      assert.calledWith(query.secondCall, match(/INSERT INTO metrics/), match.array.startsWith(['Stint pace copy']));
    });

    it(`should try "<name> copy 2" when the first copy name is taken ${TestTypes.EXTERNAL}`, async () => {
      query.onFirstCall().resolves({ rows: [row()] });
      query.onSecondCall().rejects(unique('metrics_name_key'));
      query.onThirdCall().resolves({ rows: [row({ name: 'Stint pace copy 2' })] });

      await cloneMetric(pool, 5);

      assert.calledWith(query.thirdCall, match.string, match.array.startsWith(['Stint pace copy 2']));
    });
  });

  describe('seedBuiltins', () => {
    it(`should upsert every built-in, exposed under its slug ${TestTypes.EXTERNAL}`, async () => {
      await seedBuiltins(pool);

      for (const b of BUILTINS) {
        assert.calledWith(query, match(/INSERT INTO metrics/), [b.name, b.description, b.definition, b.slug]);
      }
    });

    it(`should take each built-in's slug back from a user metric first ${TestTypes.EXTERNAL}`, async () => {
      await seedBuiltins(pool);

      assert.calledWith(query.firstCall, match(/UPDATE metrics SET slug = NULL/), [BUILTINS[0].slug, BUILTINS[0].name]);
    });
  });
});
