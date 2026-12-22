import { expect } from 'chai';
import {
  ApiConfig,
  AppUrlSchema,
  ClientRedisUrlSchema,
  DesktopAuthSchema,
  ExploreConfigSchema,
  MetricsConfigSchema,
  PipelineConfigSchema,
  PublicUrlSchema,
  TrustProxySchema,
} from './config.js';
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
      persistence: {
        queueMax: 10_000,
        flushMs: 1_000,
        sampleHz: 1,
        retentionDays: 30,
        shutdownDrainMs: 12_000,
      },
    });

    expect(config.persistence.shutdownDrainMs).to.equal(12_000);
  });
});

describe('PublicUrlSchema', () => {
  it(`should accept an https origin ${TestTypes.UNIT}`, () => {
    expect(PublicUrlSchema.parse('https://iengineer.example.com')).to.equal(
      'https://iengineer.example.com',
    );
  });

  it(`should keep only the origin of a URL ending in a slash ${TestTypes.UNIT}`, () => {
    expect(PublicUrlSchema.parse('https://iengineer.example.com/')).to.equal(
      'https://iengineer.example.com',
    );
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
    expect(
      ApiConfig.parse({ port: 3000, host: '0.0.0.0', publicUrl: 'https://x.example/' }).publicUrl,
    ).to.equal('https://x.example');
  });

  it(`should trust no proxy by default ${TestTypes.UNIT}`, () => {
    expect(ApiConfig.parse(undefined).trustProxy).to.equal(undefined);
  });

  it(`should allow a section without trustProxy ${TestTypes.UNIT}`, () => {
    expect(ApiConfig.parse({ port: 3000, host: '0.0.0.0' }).trustProxy).to.equal(undefined);
  });

  it(`should read a section's trustProxy ${TestTypes.UNIT}`, () => {
    expect(ApiConfig.parse({ port: 3000, host: '0.0.0.0', trustProxy: 1 }).trustProxy).to.equal(1);
  });
});

describe('TrustProxySchema', () => {
  it(`should accept true to trust every proxy ${TestTypes.UNIT}`, () => {
    expect(TrustProxySchema.parse(true)).to.equal(true);
  });

  it(`should accept false to trust none ${TestTypes.UNIT}`, () => {
    expect(TrustProxySchema.parse(false)).to.equal(false);
  });

  it(`should accept a hop count of 1 ${TestTypes.UNIT}`, () => {
    expect(TrustProxySchema.parse(1)).to.equal(1);
  });

  it(`should accept a hop count of 0 ${TestTypes.UNIT}`, () => {
    expect(TrustProxySchema.parse(0)).to.equal(0);
  });

  it(`should reject a negative hop count ${TestTypes.UNIT}`, () => {
    expect(TrustProxySchema.safeParse(-1).success).to.equal(false);
  });

  it(`should reject a fractional hop count ${TestTypes.UNIT}`, () => {
    expect(TrustProxySchema.safeParse(1.5).success).to.equal(false);
  });

  it(`should accept a named subnet ${TestTypes.UNIT}`, () => {
    expect(TrustProxySchema.parse('uniquelocal')).to.equal('uniquelocal');
  });

  it(`should accept a comma-separated list of addresses and subnets ${TestTypes.UNIT}`, () => {
    expect(TrustProxySchema.parse('loopback, 10.0.0.0/8')).to.equal('loopback, 10.0.0.0/8');
  });

  it(`should trim the whitespace around a string ${TestTypes.UNIT}`, () => {
    expect(TrustProxySchema.parse('  loopback ')).to.equal('loopback');
  });

  it(`should reject an empty string ${TestTypes.UNIT}`, () => {
    expect(TrustProxySchema.safeParse('').success).to.equal(false);
  });

  it(`should reject a string of only whitespace ${TestTypes.UNIT}`, () => {
    expect(TrustProxySchema.safeParse('   ').success).to.equal(false);
  });

  it(`should reject null ${TestTypes.UNIT}`, () => {
    expect(TrustProxySchema.safeParse(null).success).to.equal(false);
  });

  it(`should reject an object ${TestTypes.UNIT}`, () => {
    expect(TrustProxySchema.safeParse({ hops: 1 }).success).to.equal(false);
  });
});

describe('AppUrlSchema', () => {
  for (const good of ['http://localhost:5173', 'https://x.example', 'https://x.example/app']) {
    it(`should accept ${good} ${TestTypes.UNIT}`, () => {
      expect(AppUrlSchema.parse(good)).to.equal(good);
    });
  }

  for (const bad of [
    'https://x.example/?q=1',
    'https://x.example/#top',
    'ftp://x.example',
    'localhost:5173',
  ]) {
    it(`should refuse ${bad} ${TestTypes.UNIT}`, () => {
      expect(AppUrlSchema.safeParse(bad).success).to.equal(false);
    });
  }
});

describe('DesktopAuthSchema', () => {
  it(`should accept an issuer URL and a client id ${TestTypes.UNIT}`, () => {
    expect(
      DesktopAuthSchema.safeParse({
        issuer: 'https://auth.example/application/o/desk/',
        clientId: 'desk',
      }).success,
    ).to.equal(true);
  });

  it(`should refuse an issuer that is not a URL ${TestTypes.UNIT}`, () => {
    expect(
      DesktopAuthSchema.safeParse({ issuer: 'auth.example', clientId: 'desk' }).success,
    ).to.equal(false);
  });

  it(`should refuse an empty client id ${TestTypes.UNIT}`, () => {
    expect(
      DesktopAuthSchema.safeParse({ issuer: 'https://auth.example/', clientId: '' }).success,
    ).to.equal(false);
  });
});

describe('ClientRedisUrlSchema', () => {
  for (const good of [
    'redis://homelab:6379',
    'rediss://redis.example.com',
    'redis://192.168.1.20:6379/',
  ]) {
    it(`should accept ${good} ${TestTypes.UNIT}`, () => {
      expect(ClientRedisUrlSchema.safeParse(good).success).to.equal(true);
    });
  }

  for (const bad of [
    'redis://iracing-client:secret@homelab:6379',
    'redis://user@homelab:6379',
    'http://homelab:6379',
    'redis://homelab:6379/2',
    'redis://homelab:6379?db=1',
    'homelab:6379',
  ]) {
    it(`should refuse ${bad} ${TestTypes.UNIT}`, () => {
      expect(ClientRedisUrlSchema.safeParse(bad).success).to.equal(false);
    });
  }
});

describe('ExploreConfigSchema', () => {
  it(`should give the spec's limits when the section is absent ${TestTypes.UNIT}`, () => {
    expect(ExploreConfigSchema.parse(undefined)).to.deep.equal({
      maxSessions: 3,
      maxGroups: 2,
      maxLines: 20,
      defaultLines: 10,
      maxRows: 200,
      maxPoints: 1_000,
      timeoutMs: 30_000,
      perUser: 2,
      live: { signalMs: 2_000, sampleRefetchMs: 10_000, timeoutMs: 5_000, cacheEntries: 200 },
    });
  });

  it(`should default the live settings a section leaves out ${TestTypes.UNIT}`, () => {
    expect(ExploreConfigSchema.parse({ live: { signalMs: 500 } }).live).to.deep.equal({
      signalMs: 500,
      sampleRefetchMs: 10_000,
      timeoutMs: 5_000,
      cacheEntries: 200,
    });
  });

  it(`should default the fields a section leaves out ${TestTypes.UNIT}`, () => {
    const config = ExploreConfigSchema.parse({ timeoutMs: 5_000 });
    expect(config.timeoutMs).to.equal(5_000);
    expect(config.maxRows).to.equal(200);
  });

  it(`should refuse a limit that is not a positive whole number ${TestTypes.UNIT}`, () => {
    expect(ExploreConfigSchema.safeParse({ maxLines: 0 }).success).to.equal(false);
  });
});

describe('MetricsConfigSchema', () => {
  it(`should allow 25 metrics per user when the section is absent ${TestTypes.UNIT}`, () => {
    expect(MetricsConfigSchema.parse(undefined)).to.deep.equal({ maxPerUser: 25 });
  });

  it(`should keep the limit a section sets ${TestTypes.UNIT}`, () => {
    expect(MetricsConfigSchema.parse({ maxPerUser: 5 }).maxPerUser).to.equal(5);
  });

  it(`should refuse a limit below one ${TestTypes.UNIT}`, () => {
    expect(MetricsConfigSchema.safeParse({ maxPerUser: 0 }).success).to.equal(false);
  });
});
