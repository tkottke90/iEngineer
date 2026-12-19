#!/usr/bin/env bash
# The mechanical steps of a release, shared by the release skill (.agents/skills/release/SKILL.md) and the tag
# workflow (.github/workflows/release.yml), so the local and CI paths cannot drift. Judgment work (the changelog,
# whether a change is breaking) is the skill's. Design: Docs/Specs/release-deployment.md §5.
set -euo pipefail
cd "$(dirname "$0")/.."

RELEASE_BRANCH="${RELEASE_BRANCH:-main}"
TAG_PREFIX="v"
BUILD_CMD="npm run build && npm run typecheck && npm run lint && npm test"
WORKFLOW="release.yml"
# Dry-run tags: anchored, so they can never collide with a real tag (prereleases are not supported).
DRY_RUN_PATTERN='-(dry-run|test)-[0-9]+$'

run() { echo "==> $*"; "$@"; }
is_dry_run_tag() { [[ "$1" =~ $DRY_RUN_PATTERN ]]; }
current_version() { node -p "require('./package.json').version"; }
# The version a dry-run or release tag names: the tag without its prefix and any dry-run suffix.
version_of_tag() { local v="${1#"$TAG_PREFIX"}"; echo "${v%%-*}"; }

# MAJOR.MINOR.PATCH for a bump word or an explicit version.
next_version() {
  local bump="$1" cur major minor patch
  cur="$(current_version)"
  IFS=. read -r major minor patch <<<"$cur"
  case "$bump" in
    major) echo "$((major + 1)).0.0" ;;
    minor) echo "${major}.$((minor + 1)).0" ;;
    patch) echo "${major}.${minor}.$((patch + 1))" ;;
    *)
      [[ "$bump" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "not major, minor, patch or X.Y.Z: $bump" >&2; exit 2; }
      echo "$bump" ;;
  esac
}

previous_tag() {
  git tag --list "${TAG_PREFIX}[0-9]*" --sort=-v:refname | grep -vE -e "$DRY_RUN_PATTERN" | grep -vx "${1:-}" | head -1 || true
}

phase="${1:-}"
shift || true

case "$phase" in
  # --- local phases --------------------------------------------------------------------------------------------------
  preflight)
    fail=0
    [ -z "$(git status --porcelain)" ] || { echo "FAIL: the working tree is not clean" >&2; fail=1; }
    gh auth status >/dev/null 2>&1 || { echo "FAIL: gh is not authenticated" >&2; fail=1; }
    [ "$(git rev-parse --abbrev-ref HEAD)" = "$RELEASE_BRANCH" ] || { echo "FAIL: not on $RELEASE_BRANCH" >&2; fail=1; }
    git fetch origin "$RELEASE_BRANCH" -q
    [ "$(git rev-list --count "HEAD..origin/$RELEASE_BRANCH")" = "0" ] || { echo "FAIL: the branch is behind origin" >&2; fail=1; }
    node scripts/sync-version.mjs --check >/dev/null || { echo "FAIL: the version files disagree (node scripts/sync-version.mjs)" >&2; fail=1; }
    exit $fail ;;

  pkg-info)
    echo "NAME=iengineer"
    echo "CURRENT_VERSION=$(current_version)"
    echo "LAST_TAG=$(previous_tag)" ;;

  build-guard)
    echo "==> $BUILD_CMD"
    bash -c "$BUILD_CMD" ;;

  # What changed since the last release that could break an older client or server or an existing install. The skill
  # reads these and decides; a candidate is a place to look, not a verdict.
  breaking-candidates)
    base="${1:-$(previous_tag)}"
    if [ -z "$base" ]; then echo "NO_PREVIOUS_TAG (first release: nothing to compare)"; exit 0; fi
    range="$base..HEAD"
    found=0
    candidate() { found=1; echo "CANDIDATE [$1] $2"; }
    while read -r status file; do
      [ -n "$file" ] || continue
      case "$file" in
        Docs/Specs/contracts/*)
          if git diff "$range" -- "$file" | grep -qE '^-[^-]'; then candidate contract "$file has removed or changed lines"; fi ;;
      esac
    done < <(git diff --name-status "$range" -- Docs/Specs/contracts)
    # Migrations: a new migration that drops, renames, retypes or tightens something an older server version reads.
    for m in $(git diff --name-only --diff-filter=A "$range" -- apps/server/migrations/app); do
      case "$m" in *.sql) if grep -qiE 'DROP (TABLE|COLUMN)|RENAME|ALTER COLUMN .* (TYPE|SET NOT NULL)|DROP CONSTRAINT' "$m"; then candidate migration "$m"; fi ;; esac
    done
    # Config: a key the user's config.yaml may hold that is gone or renamed. Removed lines in the schema are the signal.
    if git diff "$range" -- apps/server/src/types/config.ts | grep -E '^-[^-]' | grep -qE '^\-\s+[A-Za-z_]+:'; then
      candidate config "apps/server/src/types/config.ts removes or renames a key"
    fi
    # The client's Redis rules: an older client must still be allowed what it does.
    if git diff "$range" -- apps/server/src/entities/client-credentials.ts infra/redis/start.sh | grep -qE "^-.*(CLIENT_ACL_RULES|\+xadd|\+setex|\+subscribe|\+publish|'\+|~iracing)"; then
      candidate client-acl "the client's Redis rules lost something"
    fi
    [ "$found" = 1 ] || echo "NO_CANDIDATES" ;;

  bump-version)
    bump="${1:?usage: bump-version <major|minor|patch|X.Y.Z> [--dry-run]}"
    dry=0; [ "${2:-}" = "--dry-run" ] && dry=1
    new="$(next_version "$bump")"
    if [ "$dry" = 1 ]; then
      tag="${TAG_PREFIX}${new}-dry-run-$(date +%s)"
      git tag -a "$tag" -m "Dry run of ${TAG_PREFIX}${new}"
    else
      tag="${TAG_PREFIX}${new}"
      git rev-parse -q --verify "refs/tags/$tag" >/dev/null && { echo "the tag $tag already exists" >&2; exit 1; }
      node scripts/sync-version.mjs "$new" >/dev/null
      git add package.json package-lock.json apps/server/package.json apps/frontend/package.json apps/tauri-client/package.json \
        apps/tauri-client/src-tauri/tauri.conf.json apps/tauri-client/src-tauri/Cargo.toml apps/tauri-client/src-tauri/Cargo.lock
      git commit -q -m "chore: release ${TAG_PREFIX}${new}"
      git tag -a "$tag" -m "Release ${TAG_PREFIX}${new}"
    fi
    echo "NEW_TAG=$tag"
    echo "NEW_VERSION=$new" ;;

  changelog-range)
    new="${1:?usage: changelog-range <tag>}"
    prev="$(previous_tag "$new")"
    if [ -z "$prev" ]; then echo "PREV_TAG=(none)"; git log --oneline "$new"
    else echo "PREV_TAG=$prev"; git log --oneline "$prev..$new"; fi ;;

  publish)
    tag="${1:?usage: publish <tag> <changelog-file>}"
    notes="${2:?usage: publish <tag> <changelog-file>}"
    run git push origin "$(git rev-parse --abbrev-ref HEAD)"
    run git push origin "$tag"
    if is_dry_run_tag "$tag"; then echo "SKIP: a dry run makes no GitHub Release"
    else run gh release create "$tag" --title "$tag" --notes-file "$notes"; fi ;;

  # Follows the workflow the tag started and lists what ended up on the Release.
  watch)
    tag="${1:?usage: watch <tag>}"
    sha="$(git rev-list -n1 "$tag")"
    echo "==> waiting for the $WORKFLOW run of $tag"
    run_id=""
    for _ in $(seq 1 30); do
      run_id="$(gh run list --workflow "$WORKFLOW" --commit "$sha" --json databaseId,headBranch --jq "map(select(.headBranch == \"$tag\")) | .[0].databaseId // empty" 2>/dev/null || true)"
      [ -n "$run_id" ] && break
      sleep 5
    done
    [ -n "$run_id" ] || { echo "FAIL: no $WORKFLOW run started for $tag" >&2; exit 1; }
    gh run watch "$run_id" --exit-status || { echo "FAIL: the run failed: $(gh run view "$run_id" --json url --jq .url)" >&2; exit 1; }
    if ! is_dry_run_tag "$tag"; then gh release view "$tag" --json assets --jq '.assets[] | "ASSET \(.name) (\(.size) bytes)"'; fi ;;

  # --- CI phases -----------------------------------------------------------------------------------------------------
  detect-dry-run)
    tag="${1:?usage: detect-dry-run <tag>}"
    if is_dry_run_tag "$tag"; then echo "is_dry_run=true"; else echo "is_dry_run=false"; fi
    v="$(version_of_tag "$tag")"
    echo "version=$v"
    IFS=. read -r major minor _ <<<"$v"
    echo "major=$major"
    echo "minor=$minor" ;;

  updater-key)
    # The updater refuses every update whose signature does not match this key, so a real release built while it is
    # still the placeholder would ship a client that can never update.
    if grep -q 'REPLACE' apps/tauri-client/src-tauri/tauri.conf.json; then
      echo "plugins.updater.pubkey in tauri.conf.json is still the placeholder (npx tauri signer generate)" >&2
      exit 1
    fi
    echo "ok: updater key set" ;;
  verify-tag-version)
    tag="${1:?usage: verify-tag-version <tag>}"
    node scripts/sync-version.mjs --check >/dev/null || { echo "the version files disagree (node scripts/sync-version.mjs)" >&2; exit 1; }
    # A dry-run tag points at an ordinary commit, so only a real tag has to name the repo's version.
    if ! is_dry_run_tag "$tag" && [ "$tag" != "${TAG_PREFIX}$(current_version)" ]; then
      echo "the tag $tag does not name the repo's version ${TAG_PREFIX}$(current_version)" >&2
      exit 1
    fi
    echo "ok: $tag" ;;

  # The files someone needs to run a release without a checkout: compose, Redis's startup script, the example config and
  # an .env naming the version.
  deploy-kit)
    tag="${1:?usage: deploy-kit <tag> <out-dir> [image]}"
    out="${2:?usage: deploy-kit <tag> <out-dir> [image]}"
    image="${3:-iengineer-server}"
    version="$(version_of_tag "$tag")"
    mkdir -p "$out/iengineer/redis" "$out/iengineer/config"
    cp infra/docker-compose.yml "$out/iengineer/docker-compose.yml"
    cp infra/redis/start.sh "$out/iengineer/redis/start.sh"
    cp infra/config/config.yaml "$out/iengineer/config/config.yaml"
    { echo "# iEngineer ${version}. Copy to .env and set the passwords."; echo "IENGINEER_IMAGE=${image}"; echo "IENGINEER_VERSION=${version}"; echo; sed -n '/^REDIS_SERVER_PASSWORD/p; /^POSTGRES_/p; /^PORT=/p' .env.example; } > "$out/iengineer/.env.example"
    tar -C "$out" -czf "$out/iengineer-deploy-${version}.tar.gz" iengineer
    echo "$out/iengineer-deploy-${version}.tar.gz" ;;

  # The registry tags of an image: the exact version, its minor line and its major line, and latest.
  image-tags)
    tag="${1:?usage: image-tags <tag>}"
    v="$(version_of_tag "$tag")"
    IFS=. read -r major minor _ <<<"$v"
    echo "$v"; echo "${major}.${minor}"; echo "$major"; echo "latest" ;;

  *) echo "usage: release.sh <preflight|pkg-info|build-guard|updater-key|breaking-candidates|bump-version|changelog-range|publish|watch|detect-dry-run|verify-tag-version|deploy-kit|image-tags>" >&2; exit 1 ;;
esac
