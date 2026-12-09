# CI

`.github/workflows/ci.yml` runs on every push to `dev` or `main`, every pull request, and `workflow_dispatch`, on
GitHub's included Actions minutes (free: 2,000 a month for private repos; a newer push cancels the older run).

- **Typecheck and test**: `tools/ci-deps.sh` clones the private `link:` siblings (`maia-ui`, `holo-arsenal`, `theory`,
  `push-mapper`) with the read token, runs `bun install` and `bun link` in each, then `bun install` in ozo. After that,
  `bun run check` (tsc and `bun test`). No multi-flavour Vite build — that is too heavy for this job.
- **Umbra privacy scan**: a pinned copy of Umbra scans the repo with its generic rules (home paths, keys, private
  addresses, never-distribute lists). The private terms stay on the owner's machine, so the full scan stays the local
  commit and push hooks.

Both jobs need one secret (repo → Settings → Secrets and variables → Actions): `VIVIV_IO_READ_TOKEN`, a fine-grained
token from this account with **Contents: Read-only** on `umbra`, `maia-ui`, `holo-arsenal`, `theory`, and `push-mapper`,
with an expiry. Without it each job prints a yellow warning and skips (so fork PRs do not hard-fail on secrets).

Nothing here deploys.
