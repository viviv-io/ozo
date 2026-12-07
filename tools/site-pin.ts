// `bun tools/site-pin.ts <show|reset|push|status> [project ...]`: the PIN for ozo's private sites (ozo.viviv.io,
// fm.ozo.viviv.io, viviv.io). The PIN lives only in this Mac's Keychain; the Pages projects hold only its hash.
//   show            prints the PIN (to this terminal only)
//   reset           a new random 4-digit PIN: Keychain first (the old one kept as ozo-site-pin-previous), then its
//                   hash to every project's production and preview (everyone is logged out)
//   push [project]  pushes the current PIN's hash again (to the named projects, else all): after a failed push, or
//                   when a new site joins
//   guest <hours>   a temporary guest code read from stdin (never argv): Keychain ozo-site-guest-pin, and
//                   GUEST_PIN_HASH + GUEST_EXPIRES (now + hours) to every project; the gate takes it only until then
//   status          when the hash last went where (no PIN, no hash)
//   owner-key       owner sign-in: OWNER_TOKEN_KEY (Keychain ozo-site-owner-key, made once) to every project
//   enroll [min]    a one-time enrol code for the first passkey (Keychain ozo-site-enroll, default 15 min): its hash
//                   and end time to every project. The code is never printed; the hypership app reads the Keychain.
//   totp            a new TOTP seed (Keychain ozo-site-totp) as OWNER_TOTP to every project. Never printed.
//   join <project>  a new gated site gets the secrets the others share, unchanged: PIN_HASH, OWNER_TOKEN_KEY,
//                   OWNER_TOTP, and the current guest code with its same end time while it is open. Never printed.
// The same as the Command center's Site PIN card (dev build). Wrangler needs Node 22+; node@24 is put first on PATH.
import { PROJECTS, enroll, guest, joinSite, overview, ownerKey, push, readPin, reset, totp, type State } from '../modules/site-pin';

const [cmd, ...args] = process.argv.slice(2);
const rest = cmd === 'guest' || cmd === 'enroll' ? args.slice(1) : args;
const projects = rest.length ? rest : [...PROJECTS];
const unknown = projects.filter((p) => !(PROJECTS as readonly string[]).includes(p));
if (unknown.length) { console.error(`Unknown project: ${unknown.join(', ')} (known: ${PROJECTS.join(', ')})`); process.exit(2); }

const report = (s: State) => {
  console.log(`${s.action ?? 'nothing yet'}${s.at ? ` at ${s.at}` : ''}`);
  for (const p of s.pushes) console.log(`  ${p.ok ? '✓' : '✗'} ${p.secret ?? 'PIN_HASH'} → ${p.project} (${p.env}) ${p.at}${p.note ? `: ${p.note}` : ''}`);
  if (s.guestExpires) console.log(`  guest code valid until ${s.guestExpires} (${new Date(s.guestExpires).toLocaleString()})`);
  return s.pushes.every((p) => p.ok);
};

if (cmd === 'show') {
  const pin = await readPin();
  if (!pin) { console.error('No PIN in the Keychain yet: run `bun tools/site-pin.ts reset`.'); process.exit(1); }
  console.log(pin);
} else if (cmd === 'reset') {
  console.log(`Resetting: new PIN to the Keychain, then its hash to ${PROJECTS.join(', ')} (production and preview)…`);
  process.exit(report(await reset(undefined, undefined, projects)) ? 0 : 1);
} else if (cmd === 'push') {
  console.log(`Pushing the Keychain PIN's hash to ${projects.join(', ')} (production and preview)…`);
  process.exit(report(await push(undefined, undefined, projects)) ? 0 : 1);
} else if (cmd === 'guest') {
  const hours = Number(args[0]);
  if (process.stdin.isTTY) console.error('Type the guest code, then Return and Ctrl-D (nothing is echoed to a file or the history).');
  const code = (await Bun.stdin.text()).trim();
  console.log(`Guest code for ${hours} h: Keychain first, then GUEST_PIN_HASH and GUEST_EXPIRES to ${projects.join(', ')}…`);
  process.exit(report(await guest(code, hours, undefined, undefined, projects)) ? 0 : 1);
} else if (cmd === 'owner-key') {
  console.log(`Owner key: Keychain (made once), then OWNER_TOKEN_KEY to ${projects.join(', ')}…`);
  process.exit(report(await ownerKey(undefined, undefined, projects)) ? 0 : 1);
} else if (cmd === 'enroll') {
  const minutes = Number(args[0] ?? 15);
  console.log(`Enrol code for ${minutes} min: Keychain first, then OWNER_ENROLL_HASH and OWNER_ENROLL_EXPIRES to ${projects.join(', ')}…`);
  const s = await enroll(minutes, undefined, undefined, projects);
  const ok = report(s);
  console.log(`  enrol code valid until ${new Date(s.enrollExpires).toLocaleString()}`);
  process.exit(ok ? 0 : 1);
} else if (cmd === 'join') {
  if (!rest.length) { console.error('usage: bun tools/site-pin.ts join <project ...>'); process.exit(2); }
  console.log(`Joining ${projects.join(', ')}: the shared PIN, owner key, TOTP seed and open guest code, unchanged…`);
  process.exit(report(await joinSite(projects)) ? 0 : 1);
} else if (cmd === 'totp') {
  console.log(`TOTP seed: Keychain, then OWNER_TOTP to ${projects.join(', ')}…`);
  process.exit(report(await totp(undefined, undefined, projects)) ? 0 : 1);
} else if (cmd === 'status') {
  const o = await overview();
  console.log(`PIN in the Keychain (${o.service}): ${o.hasPin ? 'yes' : 'no'}`);
  report(o.state);
} else {
  console.error('usage: bun tools/site-pin.ts <show|reset|push|status> [project ...] | guest <hours> [project ...] (code on stdin) | owner-key | enroll [minutes] | totp');
  process.exit(2);
}
