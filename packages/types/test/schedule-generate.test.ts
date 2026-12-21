import { expect } from 'chai';
import { checkPlan, type PlanInput, type PlanMember } from '../src/schedule-check.js';
import {
  evaluatePlan,
  generatePlans,
  type Candidate,
  type GenerateResult,
} from '../src/schedule-generate.js';
import { hoursTouched, type PositionRole, type SchedulePosition } from '../src/schedules.js';

const TOM = 1;
const BEN = 2;
const ANN = 3;

const START = '2027-01-23T12:00:00Z';
const H = (hour: number) => `2027-01-23T${String(hour).padStart(2, '0')}:00:00.000Z`;

const member = (userId: number, over: Partial<PlanMember> = {}): PlanMember => ({
  userId,
  availability: {},
  availabilitySet: false,
  preferredHours: [],
  timeZone: null,
  targetStints: null,
  preferencesSet: false,
  ...over,
});

/** Six one-hour slots from 12:00 UTC, 100-second laps, three members, no rules. */
function plan(
  over: Partial<PlanInput> = {},
  settings: Partial<PlanInput['settings']> = {},
): PlanInput {
  return {
    settings: {
      startsAt: START,
      durationMin: 360,
      stintMin: 60,
      lapTimeMs: 100_000,
      maxStintsInRow: null,
      minRestMin: null,
      minStints: null,
      ...settings,
    },
    members: [member(TOM), member(BEN), member(ANN)],
    positions: [],
    ...over,
  };
}

const at = (slotNo: number, userId: number, role: PositionRole = 'driver'): SchedulePosition => ({
  slotNo,
  role,
  userId,
});

function candidates(result: GenerateResult): Candidate[] {
  if (!result.ok) throw new Error(`impossible: ${JSON.stringify(result.impossible)}`);
  return result.candidates;
}

const holder = (c: Candidate, slotNo: number, role: PositionRole) =>
  c.positions.find((p) => p.slotNo === slotNo && p.role === role)?.userId;

/** Preferences a plan misses: driving slots outside preferred hours, plus each target's distance. */
const missed = (c: Candidate) =>
  c.check.unmet.reduce(
    (sum, u) =>
      sum + u.outsideHours.length + (u.target ? Math.abs(u.target.driving - u.target.target) : 0),
    0,
  );

describe('generatePlans', () => {
  it('fills every open position, three times, one candidate per kind', () => {
    const all = candidates(generatePlans(plan(), 'fill'));
    expect(all.map((c) => c.kind)).to.deep.equal(['even', 'warnings', 'preferences']);
    for (const c of all) {
      expect(c.positions).to.have.length(12);
      expect(c.check.openPositions).to.equal(0);
    }
  });

  it('never puts anyone in an hour they cannot do, nor a spotter on their own stint', () => {
    const input = plan({
      members: [
        member(TOM),
        member(BEN, { availability: { [H(12)]: 'hard', [H(13)]: 'hard' } }),
        member(ANN, { availability: { [H(16)]: 'hard' } }),
      ],
    });
    for (const c of candidates(generatePlans(input, 'fill'))) {
      for (const role of ['driver', 'spotter'] as const) {
        expect([holder(c, 1, role), holder(c, 2, role)]).not.to.include(BEN);
        expect(holder(c, 5, role)).not.to.equal(ANN);
      }
      for (let n = 1; n <= 6; n++)
        expect(holder(c, n, 'spotter')).not.to.equal(holder(c, n, 'driver'));
      expect(c.check.warnings.filter((w) => w.rule === 'availability')).to.deep.equal([]);
    }
  });

  it('keeps every name in fill mode', () => {
    const named = [at(1, BEN), at(2, BEN, 'spotter'), at(4, ANN)];
    for (const c of candidates(generatePlans(plan({ positions: named }), 'fill'))) {
      expect(c.positions).to.deep.include.members(named);
      expect(c.replaced).to.deep.equal([]);
    }
  });

  it('lists the names regenerate replaces, with the name they had', () => {
    // Tom on every driver position: any even plan gives most of them to someone else.
    const named = [1, 2, 3, 4, 5, 6].map((n) => at(n, TOM));
    const [even] = candidates(generatePlans(plan({ positions: named }), 'regenerate'));
    expect(even.replaced.length).to.be.greaterThan(0);
    for (const was of even.replaced) {
      expect(was.userId).to.equal(TOM);
      expect(holder(even, was.slotNo, was.role)).not.to.equal(TOM);
    }
  });

  describe('pinned slots (A2, G9)', () => {
    it("fill leaves a pinned slot's empty positions empty", () => {
      const named = [at(2, BEN)];
      const result = generatePlans(plan({ positions: named }), 'fill', { pinned: [2, 3] });
      for (const c of candidates(result)) {
        expect(holder(c, 2, 'driver')).to.equal(BEN);
        expect(holder(c, 2, 'spotter')).to.equal(undefined);
        expect(holder(c, 3, 'driver')).to.equal(undefined);
        expect(holder(c, 3, 'spotter')).to.equal(undefined);
        expect(holder(c, 4, 'driver')).to.not.equal(undefined);
      }
    });

    it('regenerate keeps pinned slots as they are and replaces the rest', () => {
      const named = [1, 2, 3, 4, 5, 6].map((n) => at(n, TOM));
      for (const c of candidates(
        generatePlans(plan({ positions: named }), 'regenerate', { pinned: [5] }),
      )) {
        expect(holder(c, 5, 'driver')).to.equal(TOM);
        expect(holder(c, 5, 'spotter')).to.equal(undefined);
        expect(c.replaced.some((p) => p.slotNo === 5)).to.equal(false);
      }
    });

    it("never calls a pinned slot's empty position impossible", () => {
      const away = { [H(14)]: 'hard' as const };
      const result = generatePlans(
        plan({
          members: [
            member(TOM, { availability: away }),
            member(BEN, { availability: away }),
            member(ANN),
          ],
        }),
        'fill',
        { pinned: [3] },
      );
      expect(result.ok).to.equal(true);
    });
  });

  it('names the positions nobody can take, rather than guessing (G6)', () => {
    const away = { [H(14)]: 'hard' as const };
    const result = generatePlans(
      plan({
        members: [
          member(TOM, { availability: away }),
          member(BEN, { availability: away }),
          member(ANN),
        ],
      }),
      'fill',
    );
    // Slot 3 (14:00) has only Ann: she can drive it, so it is the spotter nobody can take.
    expect(result).to.deep.equal({ ok: false, impossible: [{ slotNo: 3, role: 'spotter' }] });
  });

  it('keeps a name that breaks availability and warns, which is not impossible (G10)', () => {
    const input = plan({
      members: [member(TOM, { availability: { [H(12)]: 'hard' } }), member(BEN), member(ANN)],
      positions: [at(1, TOM)],
    });
    for (const c of candidates(generatePlans(input, 'fill'))) {
      expect(holder(c, 1, 'driver')).to.equal(TOM);
      expect(c.check.warnings.map((w) => w.rule)).to.include('availability');
    }
  });

  it('makes each candidate best at what it favours (G2)', () => {
    // Twelve one-hour slots. Tom wants 6 stints in the morning (Chicago); Ben would rather not drive the first
    // three hours; one stint in a row is the limit.
    const input = plan(
      {
        members: [
          member(TOM, {
            preferredHours: [6, 7, 8, 9, 10],
            timeZone: 'America/Chicago',
            targetStints: 6,
          }),
          member(BEN, { availability: { [H(12)]: 'soft', [H(13)]: 'soft', [H(14)]: 'soft' } }),
          member(ANN, { targetStints: 2 }),
        ],
      },
      { durationMin: 720, maxStintsInRow: 1 },
    );
    const [even, fewest, prefs] = candidates(generatePlans(input, 'fill'));
    const spread = (c: Candidate) => c.stats.lapSpread!;
    const warned = (c: Candidate) => c.stats.warnings + c.stats.ratherNot;
    expect(spread(even)).to.be.at.most(Math.min(spread(fewest), spread(prefs)));
    expect(warned(fewest)).to.be.at.most(Math.min(warned(even), warned(prefs)));
    expect(missed(prefs)).to.be.at.most(Math.min(missed(even), missed(fewest)));
  });

  it('gives the same candidates for the same input', () => {
    const input = plan({
      members: [member(TOM, { targetStints: 3 }), member(BEN), member(ANN)],
      positions: [at(2, BEN)],
    });
    expect(generatePlans(input, 'fill')).to.deep.equal(generatePlans(input, 'fill'));
  });

  it('works out its figures from the plan check', () => {
    const [even] = candidates(
      generatePlans(
        plan({ members: [member(TOM, { targetStints: 2 }), member(BEN), member(ANN)] }),
        'fill',
      ),
    );
    // Six hours at 100 s laps is 216 laps; two slots each is 72 laps each.
    expect(even.stats.lapSpread).to.equal(0);
    expect(even.stats.targetsMet).to.deep.equal({ met: 1, of: 1 });
    expect(even.stats.aboveFairShare).to.equal(true);
    expect(even.stats.warnings).to.equal(even.check.warnings.length);
  });

  it('has no figures it cannot work out without a lap time', () => {
    const [even] = candidates(generatePlans(plan({}, { lapTimeMs: null }), 'fill'));
    expect(even.stats.lapSpread).to.equal(null);
    expect(even.stats.aboveFairShare).to.equal(null);
  });

  it('gives empty candidates when the race has no slots yet', () => {
    for (const c of candidates(generatePlans(plan({}, { durationMin: null }), 'fill'))) {
      expect(c.positions).to.deep.equal([]);
    }
  });

  it('still fills every position on a small evaluation budget', () => {
    for (const c of candidates(generatePlans(plan(), 'fill', { maxEvaluations: 1 }))) {
      expect(c.check.openPositions).to.equal(0);
    }
  });

  it('plans the largest race the limits allow within a few seconds (G7)', function () {
    this.timeout(20_000);
    const hours = hoursTouched(Date.parse(START), Date.parse(START) + 2880 * 60_000);
    const members = Array.from({ length: 20 }, (_, i) =>
      member(i + 1, {
        availability: Object.fromEntries(
          hours
            .filter((_, h) => (h + i) % 7 === 0)
            .map((h) => [h, i % 2 ? 'hard' : 'soft'] as const),
        ),
        preferredHours: [8, 9, 10, 11, 12],
        timeZone: 'America/Chicago',
        targetStints: 20 + i,
      }),
    );
    const input = plan(
      { members },
      { durationMin: 2880, stintMin: 5, maxStintsInRow: 3, minRestMin: 120, minStints: 2 },
    );
    const began = performance.now();
    const result = generatePlans(input, 'fill');
    expect(performance.now() - began).to.be.below(5_000);
    for (const c of candidates(result)) expect(c.check.openPositions).to.equal(0);
  });
});

describe('evaluatePlan', () => {
  it('counts warnings and rather-not positions as checkPlan does', () => {
    const members = [
      member(TOM, { availability: { [H(12)]: 'hard', [H(15)]: 'soft' } }),
      member(BEN, { availability: { [H(13)]: 'soft' } }),
      member(ANN),
    ];
    const cases: SchedulePosition[][] = [
      [],
      [at(1, TOM), at(2, TOM), at(3, TOM), at(4, BEN), at(5, TOM)],
      [at(1, BEN), at(1, BEN, 'spotter'), at(2, BEN), at(2, TOM, 'spotter'), at(4, TOM, 'spotter')],
      [at(1, ANN), at(2, ANN), at(4, ANN), at(5, ANN), at(6, BEN), at(3, TOM, 'spotter')],
    ];
    const settings = [
      {},
      { maxStintsInRow: 2 },
      { minRestMin: 90, minStints: 2 },
      { maxStintsInRow: 1, minRestMin: 60, minStints: 1 },
      { startsAt: null },
    ];
    for (const positions of cases) {
      for (const s of settings) {
        const input = plan({ members, positions }, s);
        const check = checkPlan(input);
        expect(evaluatePlan(input)).to.deep.equal(
          { warnings: check.warnings.length, notes: check.notes.length },
          JSON.stringify({ positions, s }),
        );
      }
    }
  });
});
