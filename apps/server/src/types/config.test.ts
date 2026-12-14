import { expect } from 'chai';
import { PipelineConfigSchema } from './config.js';
import { TestTypes } from '../../test/helpers/test-types.js';

describe('PipelineConfigSchema', () => {
  it(`should default the boundary queue limit to 2000 records ${TestTypes.UNIT}`, () => {
    expect(PipelineConfigSchema.parse(undefined).persistence.boundaryMax).to.equal(2_000);
  });

  it(`should default the boundary queue limit when a persistence section omits it ${TestTypes.UNIT}`, () => {
    const config = PipelineConfigSchema.parse({
      safetyMarginLaps: 0.5,
      carSampleIntervalS: 5,
      persistence: { queueMax: 10_000, flushMs: 1_000, sampleHz: 1, retentionDays: 30 },
    });

    expect(config.persistence.boundaryMax).to.equal(2_000);
  });

  it(`should give a 5000 ms shutdown drain when the section is absent ${TestTypes.UNIT}`, () => {
    expect(PipelineConfigSchema.parse(undefined).persistence.shutdownDrainMs).to.equal(5_000);
  });

  it(`should default the shutdown drain to 5000 ms when a persistence section omits it ${TestTypes.UNIT}`, () => {
    const config = PipelineConfigSchema.parse({
      safetyMarginLaps: 0.5,
      carSampleIntervalS: 5,
      persistence: { queueMax: 10_000, flushMs: 1_000, sampleHz: 1, retentionDays: 30 },
    });

    expect(config.persistence.shutdownDrainMs).to.equal(5_000);
  });

  it(`should keep a shutdown drain the section sets ${TestTypes.UNIT}`, () => {
    const config = PipelineConfigSchema.parse({
      safetyMarginLaps: 0.5,
      carSampleIntervalS: 5,
      persistence: { queueMax: 10_000, flushMs: 1_000, sampleHz: 1, retentionDays: 30, shutdownDrainMs: 12_000 },
    });

    expect(config.persistence.shutdownDrainMs).to.equal(12_000);
  });
});
