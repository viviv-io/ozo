# CI and deploys for ozo (ozo) and ozo fm

## CI (automatic)

`.github/workflows/ci-ozo.yml` runs on pushes to main and pull requests **only when ozo's code changes**
(`ozo`, `holo-arsenal`, `theory`, the two Staging files ozo's tests read, or the workflow), so the
rest of this repo's commits cost nothing. It never fetches the whole 540 MB repo: a sparse, blobless checkout of
those folders, with LFS off, so no WAVs come down.

It links maia-ui the way the owner's machine does, then runs `bun run check` (typecheck and every test),
`bun run build`, `bun run build:fm` and `bun run check:fm` (fm tests and dist checks, with a pinned Umbra scanning
`dist/fm` on its generic rules; the owner's private terms stay on his machine).

Without `VIVIV_IO_READ_TOKEN` the job prints a yellow warning and skips its work.

## Deploy ozo fm (by hand only)

Nothing deploys on push, and Cloudflare's Git integration is not connected (it would deploy on every push and skip
the owner's yes).

1. Build and listen locally (`bun run build:fm`, `bun run preview:fm`), and copy the commit's full SHA
   (`git rev-parse HEAD`). Push it to main.
2. GitHub → **Actions** → **Deploy ozo fm** → **Run workflow** → branch **main** → paste the SHA → Run.
3. The run refuses unless the SHA is exactly the commit it is deploying. Then it runs every ozo check, builds
   `dist/fm`, runs `check:fm`, and runs the same `CONFIRM_DEPLOY=1 bun run deploy:fm` as the owner's machine, which
   uploads `dist/fm` with the PIN gate in `modules/ozo-fm/functions`.
4. The run's summary shows the Pages URL, the commit and a hash of `dist/fm`. To compare with a local build:
   `cd dist/fm && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256 | shasum -a 256`.

Private repos on the free plan cannot use required reviewers on environments, so the hand-run workflow plus the
pasted SHA is the gate. The local path still works: `CONFIRM_DEPLOY=1 bun run deploy:fm` (see DEPLOY.md).

**Wrangler guard.** The deploy installs wrangler pinned at 4.170.0 (4.171 turned a `pages project create` run from a
scratch folder into public Workers), and refuses to call it unless it is in the clean checkout of the confirmed commit:
not a scratch or temp folder, no uncommitted files, `wrangler.toml` naming this project and its output folder, no
second wrangler config, `functions/` holding only the PIN gate's `_middleware.ts`, and the build holding only the
expected top-level files. If a new file is meant to ship, add it to the expected list in the workflow. To move to a
newer wrangler, change the version in the workflow after checking its release notes.

## Secrets (repo → Settings → Secrets and variables → Actions → New repository secret)

| Secret | What | Used by |
| --- | --- | --- |
| `VIVIV_IO_READ_TOKEN` | Fine-grained token made on the viviv-io account, **Contents: Read-only** on `maia-ui` and `umbra` only, with an expiry | CI, deploy |
| `CLOUDFLARE_API_TOKEN` | Cloudflare → My Profile → API Tokens → Create Custom Token: **Account → Cloudflare Pages → Edit**, on your account only | deploy |
| `CLOUDFLARE_ACCOUNT_ID` | The account ID on the Cloudflare dashboard's overview page | deploy |

## Cost

Free. GitHub Free gives 2,000 Actions minutes a month for private repos; an ozo CI run takes about 5 to 8 minutes
(the full test suite is most of it), a deploy about the same. With no payment method the spending limit is $0, so
runs stop rather than bill. Cloudflare Pages direct uploads are free and use no Cloudflare build minutes.

## Known

Some timing tests (wubuw level safety, the six-hour scheduler) time out when the machine is busy; on a shared runner
they may do the same. That is the tests' budget, not the workflow.
