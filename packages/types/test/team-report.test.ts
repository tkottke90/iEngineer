import { expect } from 'chai';
import { nextPenalty, teamReportOf, type TeamReportInput } from '../src/team-report.js';

const laps = (driverId: string, n: number, lapTime = 100) =>
  Array.from({ length: n }, () => ({ driverId, lapTime, validForPace: true }));

const input = (o: Partial<TeamReportInput> = {}): TeamReportInput => ({
  sessionKey: '1:0',
  carIdx: 3,
  race: true,
  laps: [],
  stints: [],
  incidents: [],
  seen: new Map(),
  limits: null,
  teamIncidents: null,
  lapCompleted: null,
  lapsTotal: 100,
  timeRemainingS: null,
  startedAt: null,
  now: 0,
  schedule: null,
  ...o,
});
const seen = new Map([
  ['1', 'Ann'],
  ['2', 'Bo'],
]);

describe('nextPenalty', () => {
  const limits = { firstAt: 17, everyN: 8, dqAt: 40 };
  it('counts to the first, then every step, then the disqualification', () => {
    expect(nextPenalty(13, limits)).to.include({ at: 17, toGo: 4, warning: true });
    expect(nextPenalty(17, limits)).to.include({ at: 25, warning: false });
    expect(nextPenalty(34, limits)).to.include({ at: 40, kind: 'disqualification' });
    expect(nextPenalty(40, limits)).to.equal(null);
    expect(nextPenalty(20, { firstAt: 17, everyN: null, dqAt: null })).to.equal(null);
  });
});

describe('teamReportOf', () => {
  it('works out fair share from the drivers seen, and who cannot reach it', () => {
    const out = teamReportOf(input({ laps: laps('1', 95), seen }));
    expect(out.fairShare).to.deep.equal({ laps: 13, driverCount: 2, source: 'seen' });
    expect(out.drivers.map((d) => [d.name, d.needed, d.warning])).to.deep.equal([
      ['Ann', 0, false],
      ['Bo', 13, true],
    ]);
  });

  it('holds the warning back while unrecorded laps could be theirs', () => {
    const out = teamReportOf(input({ laps: laps('1', 50), lapCompleted: 95, seen }));
    expect(out.unrecordedLaps).to.equal(45);
    expect(out.drivers.find((d) => d.name === 'Bo')!.warning).to.equal(false);
  });

  it('projects a timed race from the overall average', () => {
    const out = teamReportOf(
      input({
        lapsTotal: null,
        laps: laps('1', 10),
        startedAt: 0,
        now: 1_200_000,
        timeRemainingS: 2400,
      }),
    );
    expect(out.projectedLaps).to.equal(30);
  });

  it('computes pace statistics and incidents per stint', () => {
    const out = teamReportOf(
      input({
        seen,
        laps: [
          ...laps('1', 1, 99),
          ...laps('1', 1, 101),
          { driverId: '1', lapTime: 200, validForPace: false },
        ],
        stints: [
          { driverId: '1', startedAt: 0, endedAt: 100 },
          { driverId: '1', startedAt: 200, endedAt: null },
        ],
        incidents: [
          { driverId: '1', ts: 50, delta: 4 },
          { driverId: '1', ts: 250, delta: 1 },
        ],
        teamIncidents: 8,
      }),
    );
    const ann = out.drivers[0]!;
    expect(ann).to.include({ laps: 3, avg: 100, best: 99, incidents: 5 });
    expect(ann.stddev).to.be.closeTo(Math.SQRT2, 1e-9);
    expect(ann.stints).to.deep.equal([4, 1]);
    expect(out.incidents).to.include({ total: 8, unassigned: 3 });
    expect(out.drivers[1]).to.include({ name: 'Bo', avg: null, stddev: null });
  });

  it('takes a linked schedule’s figures, lists its roster and respects an opt-out', () => {
    const out = teamReportOf(
      input({
        seen,
        laps: laps('1', 30),
        schedule: {
          value: 20,
          driverCount: 4,
          projectedLaps: 320,
          drivers: [
            { driverId: '2', name: 'Bo', warning: true, optedOut: true },
            { driverId: null, name: 'Cy', warning: true, optedOut: false },
          ],
        },
      }),
    );
    expect(out.projectedLaps).to.equal(320);
    expect(out.fairShare).to.deep.equal({ laps: 20, driverCount: 4, source: 'schedule' });
    expect(out.drivers.map((d) => [d.name, d.laps, d.warning])).to.deep.equal([
      ['Ann', 30, false],
      ['Bo', 0, false],
      ['Cy', 0, true],
    ]);
  });

  it('gives no race figures outside a race', () => {
    const out = teamReportOf(
      input({ race: false, seen, limits: { firstAt: 4, everyN: null, dqAt: null } }),
    );
    expect(out).to.include({ projectedLaps: null, fairShare: null, laps: null });
    expect(out.incidents.limits).to.equal(null);
  });
});
