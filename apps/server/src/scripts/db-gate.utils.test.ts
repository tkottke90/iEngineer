import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { gateOutcome, migrateArgs, redact, runGate, type GateDeps } from './db-gate.utils.js';

// Contract: `prisma db migrate --json` output from prisma@8.0.0-rc.43, trimmed to the fields the gate reads.
const line = (value: unknown) => JSON.stringify(value);
const progress = line({
  kind: 'step-started',
  step: 'Running migration plan across spaces',
  commandId: 'db.migrate',
});
const APPLIED = [
  progress,
  line({
    kind: 'result',
    envelope: {
      ok: true,
      commandId: 'db.migrate',
      result: {
        ok: true,
        migrationsApplied: 1,
        signatureHash: '4358841f5dc30bc50da7567c8bb5c3d8dd5625c04f7760442446e476f307e37d',
        applied: [{ spaceId: 'app', dirName: '20261215T1758_fuel_settings' }],
        summary: 'Applied 1 migration(s) (1 operation(s)) across 1 contract space(s)',
      },
    },
  }),
].join('\n');
const UP_TO_DATE = line({
  kind: 'result',
  envelope: {
    ok: true,
    commandId: 'db.migrate',
    result: {
      ok: true,
      migrationsApplied: 0,
      signatureHash: '4358841f5dc30bc50da7567c8bb5c3d8dd5625c04f7760442446e476f307e37d',
      applied: [],
      summary: 'Already up to date',
    },
  },
});
const UNREACHABLE = line({
  kind: 'result',
  envelope: {
    ok: false,
    commandId: 'db.migrate',
    error: {
      code: 'DRIVER.CONNECTION_FAILED',
      summary: 'Database connection failed',
      why: 'connect ECONNREFUSED 127.0.0.1:1',
    },
  },
});
const PATH_UNREACHABLE = line({
  kind: 'result',
  envelope: {
    ok: false,
    commandId: 'db.migrate',
    error: {
      code: 'MIGRATION.PATH_UNREACHABLE',
      summary: 'Current contract has no planned migration path',
      why: 'No migration edge connects "4358841" to the target "f755e7e" in contract space "app".',
      nextActions: [
        {
          kind: 'run-command',
          label: 'Apply it',
          command: 'prisma db migrate --db postgresql://u:secret@db:5432/app',
        },
        { kind: 'user-choice', label: 'Review the destructive operations before applying' },
      ],
    },
  },
});

describe('db-gate utils', () => {
  describe('migrateArgs', () => {
    it(`should advance the db ref when asked (dev) ${TestTypes.UNIT}`, () => {
      expect(migrateArgs('postgresql://h/db', true)).to.deep.equal([
        'db',
        'migrate',
        '--db',
        'postgresql://h/db',
        '--json',
        '--yes',
        '--advance-ref',
        'db',
      ]);
    });

    it(`should advance no ref when not asked (production) ${TestTypes.UNIT}`, () => {
      expect(migrateArgs('postgresql://h/db', false)).to.deep.equal([
        'db',
        'migrate',
        '--db',
        'postgresql://h/db',
        '--json',
        '--yes',
        '--no-advance-ref',
      ]);
    });
  });

  describe('redact', () => {
    it(`should hide a database URL with its credentials ${TestTypes.UNIT}`, () => {
      expect(redact('run prisma db migrate --db postgresql://u:secret@db:5432/app now')).to.equal(
        'run prisma db migrate --db <database url> now',
      );
    });

    it(`should hide a postgres:// URL ${TestTypes.UNIT}`, () => {
      expect(redact('postgres://u:p@h/db')).to.equal('<database url>');
    });

    it(`should leave text without a URL as it is ${TestTypes.UNIT}`, () => {
      expect(redact('Database connection failed')).to.equal('Database connection failed');
    });
  });

  describe('gateOutcome', () => {
    it(`should start and name each migration when migrations were applied ${TestTypes.UNIT}`, () => {
      expect(gateOutcome(APPLIED)).to.deep.equal({
        action: 'start',
        lines: ['Applied migration 20261215T1758_fuel_settings', 'Database at 4358841'],
      });
    });

    it(`should start with one line when nothing was pending ${TestTypes.UNIT}`, () => {
      expect(gateOutcome(UP_TO_DATE)).to.deep.equal({
        action: 'start',
        lines: ['Database up to date at 4358841'],
      });
    });

    it(`should warn and start when the database is unreachable ${TestTypes.UNIT}`, () => {
      expect(gateOutcome(UNREACHABLE)).to.deep.equal({
        action: 'warn',
        lines: [
          'Database unreachable, starting without migrating: connect ECONNREFUSED 127.0.0.1:1',
        ],
      });
    });

    it(`should fall back to the summary when an unreachable database gives no reason ${TestTypes.UNIT}`, () => {
      const empty = UNREACHABLE.replace('connect ECONNREFUSED 127.0.0.1:1', '');
      expect(gateOutcome(empty).lines).to.deep.equal([
        'Database unreachable, starting without migrating: Database connection failed',
      ]);
    });

    it(`should stop with the code, reason and redacted next actions when a migration fails ${TestTypes.UNIT}`, () => {
      expect(gateOutcome(PATH_UNREACHABLE)).to.deep.equal({
        action: 'stop',
        lines: [
          'Migrations failed (MIGRATION.PATH_UNREACHABLE): Current contract has no planned migration path',
          'No migration edge connects "4358841" to the target "f755e7e" in contract space "app".',
          '  → prisma db migrate --db <database url>',
          '  → Review the destructive operations before applying',
        ],
      });
    });

    it(`should stop when the output has no result line ${TestTypes.UNIT}`, () => {
      expect(gateOutcome(`${progress}\nSegmentation fault`)).to.deep.equal({
        action: 'stop',
        lines: [
          'Migrations failed: prisma db migrate gave no result',
          `${progress}\nSegmentation fault`,
        ],
      });
    });

    it(`should stop when there is no output ${TestTypes.UNIT}`, () => {
      expect(gateOutcome('')).to.deep.equal({
        action: 'stop',
        lines: ['Migrations failed: prisma db migrate gave no result'],
      });
    });

    it(`should stop when a failed result has no error ${TestTypes.UNIT}`, () => {
      expect(gateOutcome(line({ kind: 'result', envelope: { ok: false } })).lines[0]).to.equal(
        'Migrations failed (unknown error): no summary',
      );
    });
  });

  describe('runGate', () => {
    let runPrisma: SinonStub<[string[]], Promise<string>>;
    let log: { info: SinonStub; warn: SinonStub; error: SinonStub };
    let deps: GateDeps;

    beforeEach(() => {
      runPrisma = stub<[string[]], Promise<string>>();
      log = { info: stub(), warn: stub(), error: stub() };
      deps = { url: () => 'postgresql://u:p@h/app', runPrisma, log, advanceRef: false };
    });

    afterEach(() => restore());

    it(`should run prisma against the config's database without advancing a ref ${TestTypes.ORCHESTRATION}`, async () => {
      runPrisma.resolves(UP_TO_DATE);
      await runGate(deps);
      assert.calledOnceWithExactly(runPrisma, migrateArgs('postgresql://u:p@h/app', false));
    });

    it(`should advance the db ref when the dev mode asks for it ${TestTypes.ORCHESTRATION}`, async () => {
      runPrisma.resolves(UP_TO_DATE);
      await runGate({ ...deps, advanceRef: true });
      assert.calledOnceWithExactly(runPrisma, migrateArgs('postgresql://u:p@h/app', true));
    });

    it(`should resolve 0 and log info when migrations were applied ${TestTypes.ORCHESTRATION}`, async () => {
      runPrisma.resolves(APPLIED);
      expect(await runGate(deps)).to.equal(0);
      assert.calledTwice(log.info);
      assert.calledWithExactly(log.info.firstCall, 'Applied migration 20261215T1758_fuel_settings');
      assert.notCalled(log.error);
    });

    it(`should resolve 0 and warn when the database is unreachable ${TestTypes.ORCHESTRATION}`, async () => {
      runPrisma.resolves(UNREACHABLE);
      expect(await runGate(deps)).to.equal(0);
      assert.calledOnce(log.warn);
      assert.notCalled(log.error);
    });

    it(`should resolve 1 and log errors when a migration fails ${TestTypes.ORCHESTRATION}`, async () => {
      runPrisma.resolves(PATH_UNREACHABLE);
      expect(await runGate(deps)).to.equal(1);
      assert.callCount(log.error, 4);
      assert.notCalled(log.info);
    });

    it(`should resolve 1 with a redacted error when prisma cannot be run ${TestTypes.ORCHESTRATION}`, async () => {
      runPrisma.rejects(new Error('spawn failed for postgresql://u:p@h/app'));
      expect(await runGate(deps)).to.equal(1);
      assert.calledOnceWithExactly(
        log.error,
        'Migrations could not run: Error: spawn failed for <database url>',
      );
    });

    it(`should resolve 1 when the database config cannot give a URL ${TestTypes.ORCHESTRATION}`, async () => {
      const url = stub().throws(new TypeError('Invalid URL'));
      expect(await runGate({ ...deps, url })).to.equal(1);
      assert.notCalled(runPrisma);
    });
  });
});
