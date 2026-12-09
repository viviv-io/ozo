#!/usr/bin/env bash
# CI-only: resolve ozo's bun `link:` deps (maia-ui, holo-arsenal, theory, @quasar/push-mapper).
# When VIVIV_IO_READ_TOKEN is set, clone those private siblings, bun link each, then bun install here.
# Without the token (forks / missing secret), print a warning and exit 2 so the workflow can skip check.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

TOKEN="${VIVIV_IO_READ_TOKEN:-}"
if [ -z "$TOKEN" ]; then
  echo "::warning title=Private link deps skipped::TODO: add the VIVIV_IO_READ_TOKEN secret (Contents: Read-only on maia-ui, holo-arsenal, theory, push-mapper, umbra). See CI-CD.md."
  exit 2
fi

SIBLINGS="${CI_SIBLINGS_DIR:-${RUNNER_TEMP:-/tmp}/siblings}"
mkdir -p "$SIBLINGS"

clone_sibling() {
  local repo="$1"
  local dir="$2"
  if [ -d "$dir/.git" ]; then
    echo "ci-deps: reuse $dir"
    return 0
  fi
  echo "ci-deps: clone viviv-io/$repo -> $dir"
  git clone --depth 1 --branch dev \
    "https://x-access-token:${TOKEN}@github.com/viviv-io/${repo}.git" \
    "$dir"
}

link_package() {
  local dir="$1"
  echo "ci-deps: bun install + bun link in $dir"
  (
    cd "$dir"
    bun install
    bun link
  )
}

clone_sibling maia-ui "$SIBLINGS/maia-ui"
clone_sibling holo-arsenal "$SIBLINGS/holo-arsenal"
clone_sibling theory "$SIBLINGS/theory"
clone_sibling push-mapper "$SIBLINGS/push-mapper"

link_package "$SIBLINGS/maia-ui"
link_package "$SIBLINGS/holo-arsenal"
link_package "$SIBLINGS/theory"
link_package "$SIBLINGS/push-mapper"

echo "ci-deps: bun install in ozo"
bun install

echo "ci-deps: ok"
