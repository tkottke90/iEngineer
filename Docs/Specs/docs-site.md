# Design: Documentation site

**Status:** Approved.
**Scope:** `apps/docs` (new), `.github/workflows/deploy-docs.yml` (new), root `package.json`, `apps/server/Dockerfile`, `eslint.config.mjs` if needed, `AGENTS.md`.
**Builds on:** `Docs/Specs/release-deployment.md` (one version, tag-driven releases).

## Intent

iEngineer has no documentation for its users. This design adds a static site at `https://docs.iengineer.racing` that is published with each release. Users run different releases, so a reader can switch to the docs for their version, and sees the latest by default.

This work is the scaffold. The pages hold placeholder text that the owner replaces later.

## Goals

- An Eleventy site in `apps/docs` with Nunjucks templates and Tailwind 4.
- Two templates: a landing page (hero) and a documentation page.
- Publishing driven by release tags.
- One copy of the docs per minor version, a version dropdown, and the latest version by default.
- At most 15 versions kept, so storage does not grow without limit.

## Non-goals

- Real documentation content.
- Search, syntax highlighting, or a dark/light switch.
- Docs for 1.0 to 1.6: those tags hold no docs.
- Publishing between releases. A typo fix ships with the next release or patch.
- Configuring DNS or the reverse proxy. The owner does that (see [Hosting](#hosting)).

## Site

`apps/docs` is an npm workspace (`@iracing-engineer/docs`) through the root's `apps/*` glob.

- **Eleventy 3**, Nunjucks for HTML and Markdown. Output goes to `dist/`, which the git, Docker, ESLint and Prettier ignore rules cover by name.
- **Tailwind 4** through `@tailwindcss/cli`, with `@tailwindcss/typography` for the Markdown body.
- **Theme:** the tokens of `@tkottke90/theme-hexagon-tactical` and `@iracing-engineer/shared-styles/theme.css`. Not `styles.css`: it fixes the page to the viewport and hides overflow, which suits the apps and breaks a document.
- **Templates:**
  - `landing.njk`: product name, one line about it, a "Read the docs" button.
  - `doc.njk`: a header with the version dropdown, a sidebar built from the pages' front matter (`title`, `order`; each folder is a collapsible section, headed and placed by its `index.md`'s `section` and `sectionOrder`), and the content.
- **Content:** Markdown under `content/docs/`, with one or two placeholder pages.
- **Build inputs:** `DOCS_PATH_PREFIX` (default `/`) and `DOCS_VERSION` (default: the root `package.json` version). Every internal link respects the prefix.
- **Scripts:** `build` and `dev`. The root `build` script includes the site, so CI fails a pull request that breaks it.

## Versions

```
docs.iengineer.racing/               redirects to /latest/
docs.iengineer.racing/latest/        newest release
docs.iengineer.racing/v/1.7/         one copy per minor version
docs.iengineer.racing/versions.json  the dropdown's list
```

A minor version is the unit because a patch only fixes things. A patch release overwrites its minor's copy.

The root redirects rather than holding the latest pages: the upload action cannot exclude folders from `sync`, so a synced root would delete `v/`.

### `versions.json`

A script generates it from git tags at each deploy, so no file is maintained by hand:

```json
{ "latest": "1.8", "versions": ["1.8", "1.7"] }
```

- A tag counts when it is a plain `vX.Y.Z` (no dry-run or test tags) and its tree holds `apps/docs/package.json`.
- Versions are compared as numbers, so 1.10 is newer than 1.9.
- A tag whose release or docs deploy failed is still listed. Re-running the failed jobs publishes its folder.

### Retention

The 15 newest minor versions are kept; `latest/` is a second copy of one of them and does not count. The limit is one constant in the version script.

- `versions.json` lists only those 15.
- Each deploy deletes the `v/X.Y/` folder of every older version. Deleting a folder that is already gone does nothing, so a missed deletion is made up by the next deploy.
- A re-run of a release outside the 15 publishes no copy.
- A link to a removed version no longer resolves.

### In the browser

Pages of an old release are never rebuilt, so they read `/versions.json` at run time and learn of newer versions.

- The dropdown keeps the reader on the same page if the chosen version has it, else opens that version's landing page.
- A page of an older version shows a banner that links to `latest`.
- If `versions.json` cannot be read, the header shows the built version with no dropdown, and the page works.

## Deploy

`.github/workflows/deploy-docs.yml` follows the owner's workflow in `tkottke90/amazing-hashbrown`.

- **Trigger:** `workflow_run` of **Release**, on success only, so a failed release publishes no docs. A run for a tag that is not a plain `vX.Y.Z` does nothing. There is no manual trigger.
- **Checkout:** the released commit (`workflow_run.head_sha`), with full history for the tags.
- **Concurrency:** one deploy at a time; a running one is not cancelled.

| Upload                                            | Source build      | Mode   | When                                                                          |
| ------------------------------------------------- | ----------------- | ------ | ----------------------------------------------------------------------------- |
| `iengineer_docs/v/X.Y/`                           | prefix `/v/X.Y/`  | `sync` | the tag is the newest patch of its minor, and the minor is one of the 15 kept |
| `iengineer_docs/latest/`                          | prefix `/latest/` | `sync` | the tag is the newest of all                                                  |
| `iengineer_docs/` (`index.html`, `versions.json`) | generated         | `copy` | always                                                                        |

After the uploads, a step removes the folders of the dropped versions with `aws s3 rm --recursive`, since the upload action cannot delete a folder on its own. It only ever removes paths under `iengineer_docs/v/`.

The conditions keep a re-run of an old release, or a patch to an old minor, from putting older pages over newer ones. `versions.json` and HTML are sent with `no-cache`.

| Kind     | Name                                                                         |
| -------- | ---------------------------------------------------------------------------- |
| Variable | `DO_SPACES_BUCKET`, `DO_SPACES_REGION`, `DO_SPACES_PUBLIC_URL`, `NPM_DOMAIN` |
| Secret   | `DO_SPACES_ACCESS_KEY_ID`, `DO_SPACES_SECRET_ACCESS_KEY`, `NPM_TOKEN`        |

`DO_SPACES_PUBLIC_URL` only forms the link printed in the workflow log.

## Hosting

The owner configures these. DigitalOcean Spaces serves no index documents, so a proxy is required, as for `tdkottke.com`.

1. A DNS record for `docs.iengineer.racing` pointing at the proxy server.
2. An HTTPS proxy host that:
   - maps `/` to the Space's `iengineer_docs/` folder;
   - serves `index.html` for a URL ending in `/`;
   - redirects a folder URL without the trailing slash to the one with it.

## Effects on the rest of the repo

- **Server image:** the lockfile gains a workspace, so the Dockerfile's `manifests` stage may need `apps/docs/package.json`. Verify with an image build.
- **Client release job:** `npm ci` also installs the docs' dependencies.
- **Versioning:** the site reads the root version. `sync-version.mjs` does not change.
- **`AGENTS.md`:** add `apps/docs` to the layout and the docs deploy to releases.

## Testing

- `node --test` for the version script: tag filtering, numeric ordering, the upload conditions, and which folders retention removes.
- `node --test` for the browser logic: the target URL when switching, and when the banner shows.
- A build with a non-root prefix, checking that links and assets carry it.
- A server image build.

The deploy workflow and the proxy can only be checked with the first release that includes the site.
