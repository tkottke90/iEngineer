import { createServer, type ServerResponse } from 'node:http';
import { CLIENT_INSTALLERS } from '../Fixtures/client-release';

// A stand-in for GitHub during an e2e run (apps/frontend/e2e/AGENTS.md), so the Get client suite never reaches the
// real one. The e2e server asks it through GITHUB_API_URL (playwright.config.ts). It answers what the server uses, the
// way GitHub does:
//   GET /repos/tkottke90/iEngineer/releases/tags/v<version>  the release, its installers named for that version
//   GET /tkottke90/iEngineer/releases/download/v<version>/<name>  302 to the "CDN", as github.com redirects
//   GET /cdn/<name>  the file: the format's signature, then zeros, at the fixture's size

const PORT = Number(process.env.FAKE_GITHUB_PORT ?? 3199);
const BASE = `http://127.0.0.1:${PORT}`;
const REPO = 'tkottke90/iEngineer';

const RELEASE = new RegExp(`^/repos/${REPO}/releases/tags/v(\\d+\\.\\d+\\.\\d+)$`);
const DOWNLOAD = new RegExp(`^/${REPO}/releases/download/v\\d+\\.\\d+\\.\\d+/([^/]+)$`);
const CDN = /^\/cdn\/([^/]+)$/;

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};
const notFound = (res: ServerResponse) =>
  json(res, 404, { message: 'Not Found', documentation_url: 'https://docs.github.com/rest' });

/** An asset as GitHub's REST API lists it (trimmed of the uploader object). */
const asset = (version: string, name: string, size: number, id: number) => ({
  url: `${BASE}/repos/${REPO}/releases/assets/${id}`,
  id,
  name,
  label: '',
  content_type: 'application/zip',
  state: 'uploaded',
  size,
  download_count: 0,
  created_at: '2026-12-22T03:20:00Z',
  updated_at: '2026-12-22T03:20:00Z',
  browser_download_url: `${BASE}/${REPO}/releases/download/v${version}/${name}`,
});

/** The installer a file name belongs to, for any version. */
const installerNamed = (name: string) =>
  Object.values(CLIENT_INSTALLERS).find(
    (installer) => installer.name(name.match(/_(\d+\.\d+\.\d+)_/)?.[1] ?? '') === name,
  );

const server = createServer((req, res) => {
  const path = new URL(req.url ?? '/', BASE).pathname;
  if (req.method !== 'GET') return notFound(res);
  if (path === '/health') return json(res, 200, { ok: true });

  const release = RELEASE.exec(path);
  if (release) {
    const version = release[1];
    const { exe, msi } = CLIENT_INSTALLERS;
    return json(res, 200, {
      url: `${BASE}/repos/${REPO}/releases/1`,
      html_url: `${BASE}/${REPO}/releases/tag/v${version}`,
      id: 1,
      tag_name: `v${version}`,
      name: `v${version}`,
      draft: false,
      prerelease: false,
      // The real release's other assets, which the server must pass over.
      assets: [
        asset(version, exe.name(version), exe.size, 1),
        asset(version, `${exe.name(version)}.sig`, 428, 2),
        asset(version, msi.name(version), msi.size, 3),
        asset(version, `${msi.name(version)}.sig`, 428, 4),
        asset(version, 'latest.json', 1905, 5),
      ],
    });
  }

  const download = DOWNLOAD.exec(path);
  if (download && installerNamed(download[1])) {
    res.writeHead(302, { location: `${BASE}/cdn/${download[1]}` });
    return res.end();
  }

  const cdn = CDN.exec(path);
  const installer = cdn && installerNamed(cdn[1]);
  if (installer) {
    const body = Buffer.alloc(installer.size);
    Buffer.from(installer.magic).copy(body);
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': String(installer.size),
    });
    return res.end(body);
  }

  return notFound(res);
});

server.listen(PORT, '127.0.0.1', () => console.log(`fake GitHub on ${BASE}`));
