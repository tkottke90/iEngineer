import { expect } from 'chai';
import { ApiConfig, AppUrlSchema, PipelineConfigSchema, PublicUrlSchema } from './config.js';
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

describe('PublicUrlSchema', () => {
  it(`should accept an https origin ${TestTypes.UNIT}`, () => {
    expect(PublicUrlSchema.parse('https://iengineer.example.com')).to.equal('https://iengineer.example.com');
  });

  it(`should keep only the origin of a URL ending in a slash ${TestTypes.UNIT}`, () => {
    expect(PublicUrlSchema.parse('https://iengineer.example.com/')).to.equal('https://iengineer.example.com');
  });

  it(`should keep a port ${TestTypes.UNIT}`, () => {
    expect(PublicUrlSchema.parse('http://192.168.1.20:3000')).to.equal('http://192.168.1.20:3000');
  });

  for (const bad of [
    'https://iengineer.example.com/app',
    'https://iengineer.example.com/?x=1',
    'https://iengineer.example.com/#top',
    'ftp://iengineer.example.com',
    'iengineer.example.com',
  ]) {
    it(`should refuse ${bad} ${TestTypes.UNIT}`, () => {
      expect(PublicUrlSchema.safeParse(bad).success).to.equal(false);
    });
  }
});

describe('ApiConfig', () => {
  it(`should have no public URL by default ${TestTypes.UNIT}`, () => {
    expect(ApiConfig.parse(undefined).publicUrl).to.equal(undefined);
  });

  it(`should allow a section without a public URL ${TestTypes.UNIT}`, () => {
    expect(ApiConfig.parse({ port: 3000, host: '0.0.0.0' }).publicUrl).to.equal(undefined);
  });

  it(`should read a section's public URL as its origin ${TestTypes.UNIT}`, () => {
    expect(ApiConfig.parse({ port: 3000, host: '0.0.0.0', publicUrl: 'https://x.example/' }).publicUrl).to.equal(
      'https://x.example',
    );
  });
});

describe('AppUrlSchema', () => {
  for (const good of ['http://localhost:5173', 'https://x.example', 'https://x.example/app']) {
    it(`should accept ${good} ${TestTypes.UNIT}`, () => {
      expect(AppUrlSchema.parse(good)).to.equal(good);
    });
  }

  for (const bad of ['https://x.example/?q=1', 'https://x.example/#top', 'ftp://x.example', 'localhost:5173']) {
    it(`should refuse ${bad} ${TestTypes.UNIT}`, () => {
      expect(AppUrlSchema.safeParse(bad).success).to.equal(false);
    });
  }
});
