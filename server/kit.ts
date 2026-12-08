// ozo's server kit: the few server pieces another app's server builds its routes from (starfield's, in
// viviv-io/starfield server/). It's the only server path ozo exports (package.json "exports": "./server/kit"), so what's
// in here is a contract: add to it when a route elsewhere needs something, and don't rename what's here without
// changing starfield too. Each piece keeps its own module; this file only names them.
//
// A server that imports the kit runs in its own process: settings and the library are read the same way ozo reads
// them, and runs started through `jobs` live in that process (their ids count from OZO_JOB_BASE, so they never clash
// with ozo's).

// HTTP helpers every route shares.
export { json, fail, body, type Ctx } from './http';
// Which build this is, and the loopback test.
export { DEV, loopback } from '../modules/mode';
// The owner-only guards for loopback and the owner's own devices on the tailnet, and GET /api/tailnet.
export { ownerHere, ownerWrite, routes as tailnetRoutes } from '../modules/tailnet';
// The project folder, ozo's own folder and its settings.
export { SANDBOX } from '../modules/library';
export { settings, APP } from '../modules/settings';
// The project's health list and the one-service ping.
export { DEFAULT_FILE as HEALTH_FILE, PING_MS, loadCfg, ping, type DiskCfg, type HealthCfg, type LoginCfg, type RepoCfg, type ServiceCfg, type ServiceState } from '../modules/services';
// Small readers: CSV (two shapes), and whether a local port answers.
export { readCsv, listening } from '../modules/command/index';
export { parseCsv } from '../modules/timeline/index';
// The site PIN: its state file (read only), the whole core for the Site PIN card's routes (sitePin: the Keychain item,
// pushes to the sites, guest codes), the instant gate's database name and the per-site probe.
export { readState as readPinState, statePath as pinStatePath, type Push } from '../modules/site-pin/index';
export * as sitePin from '../modules/site-pin/index';
export { gateDb } from '../modules/site-pin/instant';
export { hostsOf, probeAll, type Probed } from '../modules/site-pin/probe';
// A secret from the login Keychain, by service name (never logged, never sent to a page).
export { readSecret } from '../modules/broadcast/keychain';
// The stream station's config and its access rule.
export { readConfig as readStationConfig } from '../modules/broadcast/config';
export { refuse as refuseStream } from '../modules/streams/access';
// ~/.config/ozo/<name>, with the old codename's folder as a fallback.
export { configFile } from '../modules/legacy/names';
// Runs: start one, see if a tool's run is going, and their routes (list, one run, live output, stop).
export { running, start, all as allJobs, type Job } from '../modules/runner/jobs';
export { jobRoutes } from '../modules/runner/jobRoutes';
// The checkouts' branch@commit stamp (GET /api/checkout, dev only).
export { cachedCheckout } from '../modules/checkout';
