import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { TireModelEngine } from './tire-model.js';

describe('TireModel', () => {
  let engine: TireModelEngine;

  beforeEach(() => {
    engine = new TireModelEngine();
  });

  it(`degradationSignal is "nominal" when trend < 0.3s ${TestTypes.UNIT}`, () => {
    // Inject laps with increasing time < 0.3s trend
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(90.1, false, false);
    engine.onLapCompletion(90.15, false, false);
    const snap = engine.getSnapshot();
    expect(snap.degradationSignal).to.equal('nominal');
  });

  it(`degradationSignal is "watch" when trend 0.3–0.6s ${TestTypes.UNIT}`, () => {
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(90.2, false, false);
    engine.onLapCompletion(90.45, false, false);
    const snap = engine.getSnapshot();
    expect(snap.degradationSignal).to.equal('watch');
  });

  it(`degradationSignal is "critical" when trend > 0.6s ${TestTypes.UNIT}`, () => {
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(90.4, false, false);
    engine.onLapCompletion(90.8, false, false);
    const snap = engine.getSnapshot();
    expect(snap.degradationSignal).to.equal('critical');
  });

  it(`degradationSignal is "watch" when trend is exactly 0.6s (upper boundary — NOT critical) ${TestTypes.UNIT}`, () => {
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(90.3, false, false);
    engine.onLapCompletion(90.6, false, false);
    const snap = engine.getSnapshot();
    expect(snap.degradationSignal).to.equal('watch');
  });

  it(`degradationSignal is "watch" when trend is exactly 0.3s (lower boundary — NOT nominal) ${TestTypes.UNIT}`, () => {
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(90.15, false, false);
    engine.onLapCompletion(90.3, false, false);
    const snap = engine.getSnapshot();
    expect(snap.degradationSignal).to.equal('watch');
  });

  it(`outlap and inlap are excluded from stint median ${TestTypes.UNIT}`, () => {
    engine.onLapCompletion(120.0, true, false); // outlap — excluded
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(90.2, false, false);
    engine.onLapCompletion(85.0, false, true); // inlap — excluded
    const snap = engine.getSnapshot();
    // Median of [90.0, 90.2] = 90.1, trend from 90.0 to 90.1 is ~0.1 → nominal
    expect(snap.degradationSignal).to.equal('nominal');
    expect(snap.lapAge).to.equal(2); // outlap + inlap not counted
  });

  // Added in the port: the rest of the public behaviour.

  it(`should report an empty stint with Unknown compound when no lap has completed ${TestTypes.UNIT}`, () => {
    expect(engine.getSnapshot()).to.deep.equal({
      compound: 'Unknown',
      lapAge: 0,
      setsRemaining: -1,
      paceDegradationTrend: 0,
      degradationSignal: 'nominal',
      degradationConfidence: 'low',
    });
  });

  it(`should report a zero trend when only one valid lap has completed ${TestTypes.UNIT}`, () => {
    engine.onLapCompletion(95.0, false, false);

    expect(engine.getSnapshot().paceDegradationTrend).to.equal(0);
  });

  it(`should report the trend as the last valid lap minus the first ${TestTypes.UNIT}`, () => {
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(92.0, false, false);
    engine.onLapCompletion(91.0, false, false);

    expect(engine.getSnapshot().paceDegradationTrend).to.equal(1);
  });

  it(`should report medium confidence when the stint has 3 valid laps ${TestTypes.UNIT}`, () => {
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(90.0, false, false);

    expect(engine.getSnapshot().degradationConfidence).to.equal('medium');
  });

  it(`should report high confidence when the stint has 5 valid laps ${TestTypes.UNIT}`, () => {
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(90.0, false, false);

    expect(engine.getSnapshot().degradationConfidence).to.equal('high');
  });

  it(`should start a fresh stint on the new compound when the car pits ${TestTypes.UNIT}`, () => {
    engine.onLapCompletion(90.0, false, false);
    engine.onLapCompletion(91.0, false, false);

    engine.onPitStop('Hard');

    expect(engine.getSnapshot()).to.deep.include({
      compound: 'Hard',
      lapAge: 0,
      paceDegradationTrend: 0,
      degradationConfidence: 'low',
    });
  });

  it(`should forget the stint and the compound when reset for a new session ${TestTypes.UNIT}`, () => {
    engine.onPitStop('Soft');
    engine.onLapCompletion(90.0, false, false);

    engine.reset();

    expect(engine.getSnapshot()).to.deep.include({ compound: 'Unknown', lapAge: 0 });
  });
});
