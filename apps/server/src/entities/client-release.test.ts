import { expect } from 'chai';
import sinon from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import {
  createClientRelease,
  isClientReleaseUnavailable,
  pickAssets,
  releaseApiUrl,
  type ReleaseAsset,
} from './client-release.js';

const DOWNLOAD = 'https://github.com/tkottke90/iEngineer/releases/download/v1.1.0';

/** An asset as GitHub's REST API returns it (trimmed of the uploader object). */
const asset = (name: string, size: number) => ({
  url: `https://api.github.com/repos/tkottke90/iEngineer/releases/assets/${size}`,
  id: size,
  name,
  label: '',
  content_type: 'application/zip',
  state: 'uploaded',
  size,
  download_count: 3,
  created_at: '2026-12-22T03:20:00Z',
  updated_at: '2026-12-22T03:20:00Z',
  browser_download_url: `${DOWNLOAD}/${name}`,
});

const EXE = asset('iRacing.Engineer_1.1.0_x64-setup.exe', 4076554);
const EXE_SIG = asset('iRacing.Engineer_1.1.0_x64-setup.exe.sig', 428);
const MSI = asset('iRacing.Engineer_1.1.0_x64_en-US.msi', 6004736);
const MSI_SIG = asset('iRacing.Engineer_1.1.0_x64_en-US.msi.sig', 429);
const LATEST = asset('latest.json', 1905);
const SERVER_TAR = asset('iengineer-server-1.1.0.tar.gz', 299919576);
const KIT = asset('iengineer-deploy-1.1.0.tar.gz', 4213);

const EXE_FILE: ReleaseAsset = {
  kind: 'exe',
  name: 'iRacing.Engineer_1.1.0_x64-setup.exe',
  size: 4076554,
  url: `${DOWNLOAD}/iRacing.Engineer_1.1.0_x64-setup.exe`,
};
const MSI_FILE: ReleaseAsset = {
  kind: 'msi',
  name: 'iRacing.Engineer_1.1.0_x64_en-US.msi',
  size: 6004736,
  url: `${DOWNLOAD}/iRacing.Engineer_1.1.0_x64_en-US.msi`,
};

/** `GET /repos/{owner}/{repo}/releases/tags/{tag}` as GitHub answers it (trimmed). */
const release = (assets: unknown[]) => ({
  url: 'https://api.github.com/repos/tkottke90/iEngineer/releases/1',
  html_url: 'https://github.com/tkottke90/iEngineer/releases/tag/v1.1.0',
  id: 1,
  tag_name: 'v1.1.0',
  name: 'v1.1.0',
  draft: false,
  prerelease: false,
  assets,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const NOT_FOUND = () =>
  json(
    { message: 'Not Found', documentation_url: 'https://docs.github.com/rest', status: '404' },
    404,
  );

describe('releaseApiUrl', () => {
  it(`should name the tag of the given version on the client's repo ${TestTypes.UNIT}`, () => {
    expect(releaseApiUrl('1.1.0')).to.equal(
      'https://api.github.com/repos/tkottke90/iEngineer/releases/tags/v1.1.0',
    );
  });

  it(`should use another API address when one is given ${TestTypes.UNIT}`, () => {
    expect(releaseApiUrl('1.1.0', 'http://127.0.0.1:3199')).to.equal(
      'http://127.0.0.1:3199/repos/tkottke90/iEngineer/releases/tags/v1.1.0',
    );
  });

  it(`should not double the slash when the API address ends with one ${TestTypes.UNIT}`, () => {
    expect(releaseApiUrl('1.1.0', 'http://127.0.0.1:3199/')).to.equal(
      'http://127.0.0.1:3199/repos/tkottke90/iEngineer/releases/tags/v1.1.0',
    );
  });
});

describe('pickAssets', () => {
  it(`should return the setup exe and the msi when a full release is given ${TestTypes.UNIT}`, () => {
    expect(pickAssets([EXE, EXE_SIG, MSI, MSI_SIG, LATEST, SERVER_TAR, KIT])).to.deep.equal([
      EXE_FILE,
      MSI_FILE,
    ]);
  });

  it(`should return the exe first when GitHub lists the msi first ${TestTypes.UNIT}`, () => {
    expect(pickAssets([MSI, EXE])).to.deep.equal([EXE_FILE, MSI_FILE]);
  });

  it(`should return only the msi when the release has no setup exe ${TestTypes.UNIT}`, () => {
    expect(pickAssets([MSI, MSI_SIG, LATEST])).to.deep.equal([MSI_FILE]);
  });

  it(`should return nothing when the release holds only signatures and tars ${TestTypes.UNIT}`, () => {
    expect(pickAssets([EXE_SIG, MSI_SIG, LATEST, SERVER_TAR, KIT])).to.deep.equal([]);
  });

  it(`should return nothing when the release has no assets ${TestTypes.UNIT}`, () => {
    expect(pickAssets([])).to.deep.equal([]);
  });

  it(`should keep the first asset when two match the same kind ${TestTypes.UNIT}`, () => {
    const other = asset('Other_1.1.0_x64-setup.exe', 10);
    expect(pickAssets([EXE, other])).to.deep.equal([EXE_FILE]);
  });

  it(`should ignore an exe that is not a setup exe ${TestTypes.UNIT}`, () => {
    expect(pickAssets([asset('iRacing.Engineer.exe', 10)])).to.deep.equal([]);
  });
});

// Contract: GitHub REST API 2022-11-28, GET /repos/{owner}/{repo}/releases/tags/{tag}.
describe('createClientRelease', () => {
  let fetch: sinon.SinonStub;
  let clock: number;

  const subject = () =>
    createClientRelease({
      fetch: fetch as unknown as typeof globalThis.fetch,
      version: '1.1.0',
      now: () => clock,
    });

  beforeEach(() => {
    fetch = sinon.stub();
    clock = 1_000_000;
  });

  afterEach(() => sinon.restore());

  it(`should ask GitHub for the version's release with the JSON media type and a user agent ${TestTypes.EXTERNAL}`, async () => {
    fetch.resolves(json(release([EXE, MSI])));

    await subject().get();

    expect(fetch.callCount).to.equal(1);
    const [url, init] = fetch.firstCall.args;
    expect(url).to.equal('https://api.github.com/repos/tkottke90/iEngineer/releases/tags/v1.1.0');
    expect(init.headers).to.deep.equal({
      Accept: 'application/vnd.github+json',
      'User-Agent': 'iengineer-server',
    });
  });

  it(`should ask the given API address instead of GitHub's when one is set ${TestTypes.EXTERNAL}`, async () => {
    fetch.resolves(json(release([EXE, MSI])));

    await createClientRelease({
      fetch: fetch as unknown as typeof globalThis.fetch,
      version: '1.1.0',
      now: () => clock,
      apiUrl: 'http://127.0.0.1:3199',
    }).get();

    expect(fetch.firstCall.args[0]).to.equal(
      'http://127.0.0.1:3199/repos/tkottke90/iEngineer/releases/tags/v1.1.0',
    );
  });

  it(`should return the installers when GitHub has the release ${TestTypes.EXTERNAL}`, async () => {
    fetch.resolves(json(release([EXE, EXE_SIG, MSI, MSI_SIG, LATEST])));

    expect(await subject().get()).to.deep.equal([EXE_FILE, MSI_FILE]);
  });

  it(`should return nothing when GitHub has no release for the tag ${TestTypes.EXTERNAL}`, async () => {
    fetch.resolves(NOT_FOUND());

    expect(await subject().get()).to.deep.equal([]);
  });

  it(`should reject as unavailable when GitHub answers 500 ${TestTypes.EXTERNAL}`, async () => {
    fetch.resolves(json({ message: 'Server Error' }, 500));

    const error = await subject()
      .get()
      .catch((e: unknown) => e);

    expect(isClientReleaseUnavailable(error)).to.equal(true);
  });

  it(`should reject as unavailable when GitHub's rate limit answers 403 ${TestTypes.EXTERNAL}`, async () => {
    fetch.resolves(
      json(
        {
          message: 'API rate limit exceeded for 203.0.113.7.',
          documentation_url: 'https://docs.github.com/rest/using-the-rest-api/rate-limits',
        },
        403,
      ),
    );

    const error = await subject()
      .get()
      .catch((e: unknown) => e);

    expect(isClientReleaseUnavailable(error)).to.equal(true);
  });

  it(`should reject as unavailable when GitHub cannot be reached ${TestTypes.EXTERNAL}`, async () => {
    fetch.rejects(new TypeError('fetch failed'));

    const error = await subject()
      .get()
      .catch((e: unknown) => e);

    expect(isClientReleaseUnavailable(error)).to.equal(true);
  });

  it(`should reject as unavailable when the release body has no asset list ${TestTypes.EXTERNAL}`, async () => {
    fetch.resolves(json({ id: 1, tag_name: 'v1.1.0' }));

    const error = await subject()
      .get()
      .catch((e: unknown) => e);

    expect(isClientReleaseUnavailable(error)).to.equal(true);
  });

  it(`should not ask GitHub again when both installers were found ${TestTypes.EXTERNAL}`, async () => {
    fetch.resolves(json(release([EXE, MSI])));
    const lookup = subject();

    await lookup.get();
    clock += 24 * 60 * 60 * 1000;
    const second = await lookup.get();

    expect(fetch.callCount).to.equal(1);
    expect(second).to.deep.equal([EXE_FILE, MSI_FILE]);
  });

  it(`should reuse an incomplete answer within 60 s ${TestTypes.EXTERNAL}`, async () => {
    fetch.resolves(json(release([MSI])));
    const lookup = subject();

    await lookup.get();
    clock += 59_999;
    await lookup.get();

    expect(fetch.callCount).to.equal(1);
  });

  it(`should ask GitHub again once an incomplete answer is 60 s old ${TestTypes.EXTERNAL}`, async () => {
    fetch.onFirstCall().resolves(json(release([MSI])));
    fetch.onSecondCall().resolves(json(release([EXE, MSI])));
    const lookup = subject();

    await lookup.get();
    clock += 60_000;
    const second = await lookup.get();

    expect(fetch.callCount).to.equal(2);
    expect(second).to.deep.equal([EXE_FILE, MSI_FILE]);
  });

  it(`should ask GitHub again once a 404 answer is 60 s old ${TestTypes.EXTERNAL}`, async () => {
    fetch.onFirstCall().resolves(NOT_FOUND());
    fetch.onSecondCall().resolves(json(release([EXE, MSI])));
    const lookup = subject();

    await lookup.get();
    clock += 60_000;
    const second = await lookup.get();

    expect(second).to.deep.equal([EXE_FILE, MSI_FILE]);
  });

  it(`should repeat a failure without asking GitHub within 60 s ${TestTypes.EXTERNAL}`, async () => {
    fetch.rejects(new TypeError('fetch failed'));
    const lookup = subject();

    await lookup.get().catch(() => undefined);
    clock += 59_999;
    const error = await lookup.get().catch((e: unknown) => e);

    expect(fetch.callCount).to.equal(1);
    expect(isClientReleaseUnavailable(error)).to.equal(true);
  });

  it(`should ask GitHub again once a failure is 60 s old ${TestTypes.EXTERNAL}`, async () => {
    fetch.onFirstCall().rejects(new TypeError('fetch failed'));
    fetch.onSecondCall().resolves(json(release([EXE, MSI])));
    const lookup = subject();

    await lookup.get().catch(() => undefined);
    clock += 60_000;

    expect(await lookup.get()).to.deep.equal([EXE_FILE, MSI_FILE]);
  });

  it(`should make one request for concurrent callers ${TestTypes.EXTERNAL}`, async () => {
    fetch.resolves(json(release([EXE, MSI])));
    const lookup = subject();

    const [a, b] = await Promise.all([lookup.get(), lookup.get()]);

    expect(fetch.callCount).to.equal(1);
    expect(a).to.deep.equal(b);
  });
});

describe('isClientReleaseUnavailable', () => {
  it(`should be false for an ordinary error ${TestTypes.UNIT}`, () => {
    expect(isClientReleaseUnavailable(new Error('x'))).to.equal(false);
  });

  it(`should be false for null ${TestTypes.UNIT}`, () => {
    expect(isClientReleaseUnavailable(null)).to.equal(false);
  });
});
