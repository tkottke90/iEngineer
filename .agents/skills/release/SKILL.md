---
name: release
description: >
  Cuts and publishes a release of iEngineer end-to-end: checks the repo is ready, builds before touching anything,
  looks for breaking changes and recommends a major version when it finds one, bumps the version, writes an
  end-user changelog, confirms with the user, then pushes the tag, creates the GitHub Release and follows the CI run
  that attaches the artifacts. Use whenever the user wants to cut, ship or publish a release, bump the version and
  ship it, or says "release v1.2.0" / "do a patch release" — even if they only mention the version bump, since bumps
  here are meant to flow into a full release.
compatibility: >
  Requires git, node and an authenticated GitHub CLI (`gh`). The mechanical steps are in `bin/release.sh`; the tag
  workflow `.github/workflows/release.yml` calls the same script.
---

# Release

The pipeline exists to avoid one failure: cutting a version, discovering the build was broken or the change was
breaking, and burning a release to fix it. Everything that leaves a permanent mark (version commit, tag, push, public
release) happens **after** a build guard, a breaking-change check and an explicit user confirmation. Keep that
ordering.

Publishing artifacts (the server image, the installers) is **CI's job, triggered by the tag**. This skill only
prepares, tags, creates the Release (its notes) and watches. Local credentials never publish an artifact.

## Project profile

| Setting          | Value                                                                                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RELEASE_BRANCH` | `main`                                                                                                                                             |
| `TAG_PREFIX`     | `v`                                                                                                                                                |
| `VERSION_FILE`   | root `package.json`, synced to the server, frontend and Tauri client (and their lockfile entries) by `scripts/sync-version.mjs`; one version for the repo |
| `BUILD_CMD`      | `npm run build && npm run typecheck && npm run lint && npm test`                                                                                   |
| `AUDIENCE`       | people who run the server and the Windows app: what they will see, and what they must do to upgrade                                               |
| `ARTIFACTS`      | on the Release: the server image as `iengineer-server-<version>.tar.gz`, `iengineer-deploy-<version>.tar.gz` (compose, config, Redis script), the `.msi`, the `-setup.exe`, `latest.json` and signatures. Pushed to the Zot registry: the image under `<version>`, `<major>.<minor>`, `<major>` and `latest` |
| `CI_WORKFLOW`    | `.github/workflows/release.yml`                                                                                                                    |

## Versioning policy (also in `AGENTS.md`)

| Part  | Use                                                                                                  | Enforced                  |
| ----- | ---------------------------------------------------------------------------------------------------- | ------------------------- |
| MAJOR | A breaking change: an older client or server cannot work with this one, or an upgrade needs user action | yes: a mismatch is refused |
| MINOR | Features and changes that break nothing                                                              | no                        |
| PATCH | A quick fix to the same version: a missing dependency, an unexpected failure                          | no                        |

Versions are plain `X.Y.Z`; prereleases are not supported. The app and the server are refused when their majors
differ, so a wrongly chosen minor ships a broken pairing to every user.

## 0. Decide the version and the mode

1. `bin/release.sh pkg-info` → the current version and the last tag.
2. Ask which bump (**major / minor / patch / explicit version**), showing the current version, unless the user said.
   Do not settle the bump until step 2 has run: the breaking-change check can change it.
3. Ask real run vs. dry run if it isn't obvious.
4. `bin/release.sh preflight`: clean tree, `gh` authenticated, on `main`, not behind its remote, version files in
   step. If it fails, **stop and report**. Don't stash, switch branches or force anything.

## 1. Build guard

`bin/release.sh build-guard`. On failure **stop**: do not bump. Report the output verbatim; fixing the build is
outside this skill. Never skip it, even if the user is in a hurry.

## 2. Breaking changes

`bin/release.sh breaking-candidates` lists places to look since the last tag: removed or changed lines in
`Docs/Specs/contracts/`, new migrations that drop, rename, retype or tighten something, removed or renamed keys in the
server config schema (users edit `config.yaml` by hand), and losses in the client's Redis rules. A candidate is not a
verdict: read the diff behind each one.

Also read the commit list (`git log --oneline <last tag>..HEAD`) for anything the script cannot see: a changed wire
format, an API route removed or its answer changed, a behaviour an older client relies on.

- **Something breaks an older client or server, or needs the user to act:** **pause**. List each change with its file
  and why it breaks, recommend a **major** bump, and wait. If the user keeps a smaller bump, record their reason in the
  changelog.
- **The request is a patch but the range holds a feature:** say so and recommend minor. A patch is a fix to the same
  version.
- **Nothing breaks:** say "no breaking changes found" and name what you checked.

## 3. Bump the version

`bin/release.sh bump-version <bump> [--dry-run]` prints `NEW_TAG` and `NEW_VERSION`.

- **Real:** syncs the version into every file, commits `chore: release vX.Y.Z` and tags it. Nothing is pushed.
- **Dry run:** no commit and no file change; creates `vX.Y.Z-dry-run-<unix-ts>` so the real CI path is exercised
  (build and test for real, publish nothing).

## 4. Write the changelog

`bin/release.sh changelog-range <NEW_TAG>` prints the previous tag and the commits since. Write the prose to a file in
the scratchpad (`iengineer-<version>-changelog.md`):

- Write for the audience: what users will see or feel, not the mechanism.
- Skip release machinery (version bumps, lockfile-only commits).
- When a subject references `#NN`, read the PR (`gh pr view NN`). For vague subjects, read the diff. A wrong claim in
  release notes is worse than an omitted one.
- **Breaking changes first**, marked, with what the reader must do (update the app, edit `config.yaml`, ...).
- No previous tag: this is the first release; cover the full history and omit the compare link.

The updater shows these notes to people who are about to install, so lead with what changes for them.

## 5. Confirm — the only gate

Everything above is local. Everything below is public. Show the user the version, the breaking-change findings, the
full changelog and real vs. dry run, and **wait for an explicit go-ahead**.

## 6. Publish and watch

1. `bin/release.sh publish <NEW_TAG> <changelog-file>`: pushes the branch and the tag (this starts CI) and, for a real
   release only, runs `gh release create` with the changelog as the notes.
2. `bin/release.sh watch <NEW_TAG>`: follows the workflow run to the end and, for a real release, lists the assets that
   ended up on the Release. Report them against the profile's `ARTIFACTS`: anything missing is a failed release.

If a step fails, **stop and report which step failed and which already succeeded.** Do not roll back or delete pushed
things on your own; the user decides.

## What CI does

`release.yml` runs on `push: tags: ['v*']` and calls `bin/release.sh`:

1. `detect-dry-run` and `verify-tag-version`: the tag must equal the repo's version and every synced file must agree
   (a dry-run tag skips the first check). This catches a tag pushed by hand.
2. The build guard, for real, dry run or not.
3. Real tags only: build the server image, attach it to the Release as a tar and push it to Zot; build the Windows app
   (`.msi`, `-setup.exe`, signed updater files and `latest.json`) and attach them; attach the deploy kit. Uploads retry
   briefly (the Release is created moments before) and are idempotent, so a failed run can be re-run. The Zot push is
   last.

Secrets and variables the workflow needs are listed at the top of `release.yml`.

## Failure policy

After the confirm gate, **fix forward.** The tag and Release are public; cut a new patch release rather than rewriting
history. The one exception is a dry-run tag, which you clean up:

```
git tag -d <dry-run-tag>
git push origin :refs/tags/<dry-run-tag>
```

## Dry-run summary

| Phase                          | Dry run                                        |
| ------------------------------ | ---------------------------------------------- |
| preflight, build, breaking, changelog | Run for real (local, no lasting side effects) |
| bump-version                   | A suffixed tag only; no commit, no file change |
| publish                        | Pushes the branch and the tag; **no** GitHub Release |
| CI                             | Builds and tests for real; uploads and pushes nothing |
