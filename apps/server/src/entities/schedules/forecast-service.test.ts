// Contract: pg@8 Pool.query(text, values) resolves { rows }, as the actuals' tests assume.
import { expect } from 'chai';
import type { Pool } from 'pg';
import { restore, stub, type SinonStub } from 'sinon';
import { NO_ACTUALS } from '@iracing-engineer/types';
import { TestTypes } from '../../../test/helpers/test-types.js';
import type { ScheduleRow } from '../../dao/schedules.dao.js';
import { ScheduleForecastService } from './forecast-service.js';

const TOM = 1;
const at = (min: number) => new Date(Date.UTC(2027, 0, 23, 12, min));

const detail = {
  startsAt: at(0).toISOString(),
  durationMin: 240,
  stintMin: 60,
  lapTimeMs: 120_000,
  members: [{ userId: TOM, name: 'Tom', availability: {}, fairShareOptOut: false }],
  positions: [{ slotNo: 1, role: 'driver', userId: TOM }],
};

const linked = (over: Partial<ScheduleRow> = {}) => ({
  row: { raceEndedAt: null, ...over } as ScheduleRow,
  key: '9001:2',
  carIdx: 7,
});

describe('ScheduleForecastService', () => {
  let query: SinonStub;
  let get: SinonStub;
  let raceOf: SinonStub;
  let actualsFor: SinonStub;
  let service: ScheduleForecastService;

  beforeEach(() => {
    query = stub().callsFake(async (sql: string) => {
      if (sql.includes('FROM sessions'))
        return { rows: [{ started_at: at(5), planned_end_at: at(245) }] };
      if (sql.includes('FROM laps'))
        return {
          rows: [1, 2, 3].map((lap) => ({
            lap,
            lap_time: 110,
            valid_for_pace: true,
            completed_at: at(5 + lap * 2),
          })),
        };
      return { rows: [] };
    });
    get = stub().resolves(detail);
    raceOf = stub().resolves(null);
    actualsFor = stub().resolves({ ...NO_ACTUALS, session: '9001:2' });
    const pool = { query } as unknown as Pool;
    service = new ScheduleForecastService({
      schedules: { get },
      actuals: { raceOf, actualsFor, read: (fn) => fn(pool) },
      now: () => at(30).getTime(),
    });
  });

  afterEach(() => restore());

  it(`should forecast from the plan before there is a Race session ${TestTypes.ORCHESTRATION}`, async () => {
    const f = await service.forecastFor(4, TOM);
    expect(f.basis).to.equal('plan');
    expect(f.raceEnd).to.deep.equal({ at: at(240).toISOString(), source: 'plan' });
    expect(query.called || actualsFor.called).to.equal(false);
  });

  it(`should read the Race session's laps and planned end, in seconds turned to ms ${TestTypes.ORCHESTRATION}`, async () => {
    raceOf.resolves(linked());
    const f = await service.forecastFor(4, TOM);
    expect(f.basis).to.equal('race');
    expect(f.raceEnd).to.deep.equal({ at: at(245).toISOString(), source: 'session' });
    expect(f.lapTime).to.include({ workingMs: 110_000, source: 'observed' });
    const laps = query.args.find(([sql]) => String(sql).includes('FROM laps'))!;
    expect(laps[1]).to.deep.equal(['9001:2', 7, new Date(8.64e15)]);
  });

  it(`should stand on the plan's end until the session gives its own ${TestTypes.ORCHESTRATION}`, async () => {
    raceOf.resolves(linked());
    query.callsFake(async (sql: string) =>
      sql.includes('FROM sessions')
        ? { rows: [{ started_at: at(5), planned_end_at: null }] }
        : { rows: [] },
    );
    const f = await service.forecastFor(4, TOM);
    expect(f.raceEnd).to.deep.equal({ at: at(240).toISOString(), source: 'plan' });
  });

  it(`should read up to End race and forecast at that moment ${TestTypes.ORCHESTRATION}`, async () => {
    raceOf.resolves(linked({ raceEndedAt: at(200) }));
    const f = await service.forecastFor(4, TOM);
    const laps = query.args.find(([sql]) => String(sql).includes('FROM laps'))!;
    expect(laps[1][2]).to.deep.equal(at(200));
    expect(f.slots.every((s) => s.state !== 'ahead')).to.equal(true);
  });

  it(`should refuse a stranger before reading anything ${TestTypes.ORCHESTRATION}`, async () => {
    get.rejects(Object.assign(new Error('No such schedule'), { code: 'not_found' }));
    const err = await service.forecastFor(4, 9).catch((e: unknown) => e);
    expect(err).to.include({ code: 'not_found' });
    expect(raceOf.called || query.called).to.equal(false);
  });
});
