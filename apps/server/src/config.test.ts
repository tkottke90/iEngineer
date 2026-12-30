import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect } from 'chai';
import { TestTypes } from '../test/helpers/test-types.js';
import {
  adminGroupOf,
  appUrlOf,
  desktopAuthOf,
  discordSecretKeyOf,
  loadServerConfig,
  loginFailedUrl,
  postLogoutUrlFor,
} from './config.js';
import { ApiConfig, AuthConfigSchema, DiscordConfigSchema } from './types/config.js';

const CALLBACK = 'http://localhost:3000/api/v1/auth/code';

/** A config with these `auth` and `api` sections, parsed by the real schemas. */
function configWith(auth: Record<string, unknown> = {}, api: Record<string, unknown> = {}) {
  return {
    getSection: (name: string) =>
      name === 'auth'
        ? AuthConfigSchema.parse({ callbackUrl: CALLBACK, ...auth })
        : ApiConfig.parse({ port: 3000, host: '127.0.0.1', ...api }),
  } as never;
}

describe('appUrlOf', () => {
  it(`should be auth.redirectUrl when it is set ${TestTypes.UNIT}`, () => {
    expect(
      appUrlOf(
        configWith({ redirectUrl: 'http://localhost:5173' }, { publicUrl: 'https://x.example' }),
      ),
    ).to.equal('http://localhost:5173');
  });

  it(`should be api.publicUrl without a redirect URL ${TestTypes.UNIT}`, () => {
    expect(appUrlOf(configWith({}, { publicUrl: 'https://x.example' }))).to.equal(
      'https://x.example',
    );
  });

  it(`should be null with neither ${TestTypes.UNIT}`, () => {
    expect(appUrlOf(configWith())).to.equal(null);
  });
});

describe('loginFailedUrl', () => {
  it(`should be the app with ?login=failed ${TestTypes.UNIT}`, () => {
    expect(loginFailedUrl(configWith({ redirectUrl: 'http://localhost:5173' }))).to.equal(
      'http://localhost:5173/?login=failed',
    );
  });

  it(`should keep the app's path ${TestTypes.UNIT}`, () => {
    expect(loginFailedUrl(configWith({ redirectUrl: 'https://x.example/app' }))).to.equal(
      'https://x.example/app?login=failed',
    );
  });

  it(`should be /?login=failed without an app URL ${TestTypes.UNIT}`, () => {
    expect(loginFailedUrl(configWith())).to.equal('/?login=failed');
  });
});

describe('postLogoutUrlFor', () => {
  it(`should be the app URL ${TestTypes.UNIT}`, () => {
    expect(postLogoutUrlFor(configWith({ redirectUrl: 'http://localhost:5173' }))).to.equal(
      'http://localhost:5173',
    );
  });

  it(`should be the root of the callback's host without an app URL ${TestTypes.UNIT}`, () => {
    expect(postLogoutUrlFor(configWith())).to.equal('http://localhost:3000/');
  });
});

describe('desktopAuthOf', () => {
  it(`should be the desktop provider when configured ${TestTypes.UNIT}`, () => {
    const desktop = {
      issuer: 'https://auth.example/application/o/iengineer-desktop/',
      clientId: 'desk',
    };
    expect(desktopAuthOf(configWith({ desktop }))).to.deep.equal(desktop);
  });

  it(`should be null when desktop sign-in is off ${TestTypes.UNIT}`, () => {
    expect(desktopAuthOf(configWith())).to.equal(null);
  });
});

describe('adminGroupOf', () => {
  it(`should be the configured admin group ${TestTypes.UNIT}`, () => {
    expect(adminGroupOf(configWith({ adminGroup: 'iengineer-admins' }))).to.equal(
      'iengineer-admins',
    );
  });

  it(`should be null when no admin group is set ${TestTypes.UNIT}`, () => {
    expect(adminGroupOf(configWith())).to.equal(null);
  });
});

describe('discordSecretKeyOf', () => {
  const withKey = (secretKey?: string) =>
    ({
      getSection: () => DiscordConfigSchema.parse(secretKey === undefined ? {} : { secretKey }),
    }) as never;
  const KEY = Buffer.alloc(32, 7).toString('base64');

  it(`should be the decoded key when it is 32 bytes of base64 ${TestTypes.UNIT}`, () => {
    expect(discordSecretKeyOf(withKey(KEY))?.equals(Buffer.alloc(32, 7))).to.equal(true);
  });

  it(`should be null when the key is unset ${TestTypes.UNIT}`, () => {
    expect(discordSecretKeyOf(withKey())).to.equal(null);
  });

  it(`should be null when the key is empty, as an unset variable leaves it ${TestTypes.UNIT}`, () => {
    expect(discordSecretKeyOf(withKey(''))).to.equal(null);
  });

  it(`should refuse a key that is not 32 bytes ${TestTypes.UNIT}`, () => {
    expect(() => discordSecretKeyOf(withKey(Buffer.alloc(16).toString('base64')))).to.throw(
      '32 bytes',
    );
  });

  it(`should refuse a key that is not base64 ${TestTypes.UNIT}`, () => {
    expect(() => discordSecretKeyOf(withKey('not base64 at all!'))).to.throw('32 bytes');
  });
});

describe('loadServerConfig', () => {
  let dir: string;
  const saved = { dir: process.env.CONFIG_DIR, write: process.env.CONFIG_WRITE_BACK };

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'config-'));
    process.env.CONFIG_DIR = dir;
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    for (const [name, value] of [
      ['CONFIG_DIR', saved.dir],
      ['CONFIG_WRITE_BACK', saved.write],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  // The file every release ships (bin/release.sh deploy-kit), loaded as the container loads it.
  it(`should accept the config the release ships, untouched ${TestTypes.EXTERNAL}`, () => {
    const shipped = path.resolve(import.meta.dirname, '../../../infra/config/config.yaml');
    writeFileSync(path.join(dir, 'config.yaml'), readFileSync(shipped));
    process.env.CONFIG_WRITE_BACK = 'false';

    expect(() => loadServerConfig()).not.to.throw();
  });

  it(`should fill in missing keys in memory and leave the file as the user wrote it with CONFIG_WRITE_BACK=false ${TestTypes.EXTERNAL}`, () => {
    const file = path.join(dir, 'config.yaml');
    const text = 'api:\n  port: 4000\n  host: 0.0.0.0\n';
    writeFileSync(file, text);
    process.env.CONFIG_WRITE_BACK = 'false';

    const config = loadServerConfig();

    expect(config.getSection('api', ApiConfig).port).to.equal(4000);
    expect(readFileSync(file, 'utf8')).to.equal(text);
  });

  it(`should refuse a value it cannot accept with CONFIG_WRITE_BACK=false, rather than replace it ${TestTypes.EXTERNAL}`, () => {
    writeFileSync(path.join(dir, 'config.yaml'), 'api:\n  port: not-a-number\n  host: 0.0.0.0\n');
    process.env.CONFIG_WRITE_BACK = 'false';

    expect(() => loadServerConfig()).to.throw();
  });
});
