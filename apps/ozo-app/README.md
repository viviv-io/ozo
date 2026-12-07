# ozo for the Mac, iPhone and iPad

ozo's web app in its own Mac app: every page and every window a page opens (senes' second window, pops) is a real
window with its own title and remembered place, instead of a browser tab. A thin shell; everything it shows is ozo's
web app. Bundle id `io.viviv.ozo`, one target for macOS, iOS and iPadOS (like starfield's).

- **Debug** shows the dev server (http://127.0.0.1:5847, Vite hot updates) and starts `bun run dev` if it isn't
  running. **Release** shows the offline build on 47138. `defaults write io.viviv.ozo OzoBase <url>` overrides both.
- **Web MIDI** without a prompt: `Ozo/ozo-shim.js` gives ozo's own pages `navigator.requestMIDIAccess` (SysEx included,
  inputs and outputs with their port names, statechange), backed by CoreMIDI (`MIDIBridge.swift`).
- **Push 2 display**: `navigator.usb` for Ableton's Push 2 only (2982:1967), bulk writes to endpoint 1 through
  IOUSBHost (`USBBridge.swift`), so push-mapper's display code runs as it does in Chrome.
- **Microphone** granted to ozo's own pages (macOS asks once for the app). The camera asks.
- **Keeps playing in the background**: no App Nap, no hidden-page throttling, windows behind others keep rendering
  (`defaults write io.viviv.ozo keepRunningHidden -bool NO` to stop that).
- Links that leave ozo open in your browser, only when clicked. Downloads go to ~/Downloads. Dark only.
- Keys: ⌘N new window, ⌘⇧N new window on this page, ⌘W close, ⌘R reload, ⌘⇧R reload ignoring cache, ⌘1 to ⌘9 pages
  (senes, Instruments, Generate, Create, Keys, sukus, Library, Mixer, Command center), ⌘⇧H home, ⌘[ ⌘] back and forward.

## Run

```sh
tools/install.sh             # build Debug, install to ~/Applications/ozo.app, open in the background
tools/install.sh --release   # the offline build
tools/test-logic.sh          # MIDI parser, origins, titles
```

Hot reload: `ozo-app.devhot` is registered with devhot (`devhot ls`); a saved Swift, JS or plist file rebuilds and
relaunches the app in the background. Debug builds answer `tools/probe.sh windows | snap | 'eval:<js>' | key:cmd+r`
without coming forward (`Ozo/DebugProbe.swift`). The icon is `tools/icon.svg` (ozo's mark from `src/brand/favicon.svg`).

## ozo island

The deserted-island build: the same app with ozo's island web build inside, so it needs no network and no Mac, as its
own app ("ozo island", `io.viviv.ozo.island`) next to ozo. `tools/install.sh --island`, `tools/install-ios.sh --island`.
See [ISLAND.md](ISLAND.md), with the offline audit.

## iPhone and iPad

The same shell, one WKWebView per scene (`Ozo/PhoneApp.swift`; the Mac's AppKit files are behind `#if os(macOS)`).

- **Where pages come from.** A device can't reach the Mac's loopback, so it reaches the same servers over the tailnet
  (`tailscale serve`, tailnet only, never Funnel), like starfield: **Debug** shows the dev server
  `https://<mac>.<tailnet>.ts.net:5847` (Vite hot updates work), **Release** the offline build on `:47138`
  (`bun run build:full` first). The Mac's name is never in the repo: `tools/install-ios.sh` and devhot hand it over at
  launch (`-ozoHost`), the app keeps it, and a first-run screen asks for it otherwise. `OzoBase` overrides it.
- **Multi-window on iPad**: every window a page opens (senes' second window, pops) is its own window (scene), with
  the page's title; on iPhone it opens as a sheet. With a keyboard: ⌘N, ⌘⇧N, ⌘R, ⌘⇧R, ⌘[ ⌘], ⌘⇧H, ⌘1 to ⌘9, ⌘,,
  and Go → Bluetooth MIDI… (Apple's pairing panel).
- **Web MIDI** over CoreMIDI as on the Mac: USB class-compliant keyboards, Bluetooth MIDI once paired, network sessions.
- **Microphone** for ozo's own pages (iOS asks once for the app). Audio session: playback, mixing with other apps.
- **Silent until you tap**: sound needs a tap on the page (WebKit's user-gesture rule, Web Audio included).
  `-ozoMuted YES` at launch (the install script passes it) mutes the page outright.
- **Not on iOS**: the Push 2 display (IOUSBHost is Mac only), background audio (no background-audio entitlement:
  sound stops when ozo leaves the screen), starting the dev server.
- Dark only, safe areas kept, downloads go to ozo's folder in Files. The icon is `tools/icon.svg`'s mark, full bleed.

```sh
tools/install-ios.sh                  # Debug on Antares, Electra, Lyra and Pollux, launched muted
tools/install-ios.sh --device Lyra    # one device; --release for the offline build; --no-launch
```

Hot reload: `ozo-app.devhot` also builds for iOS and installs and relaunches on Antares (`PHONE=` another device,
`DEVHOT_NO_DEVICE=1` skips it). Debug launches with `-ozoProbe YES` write `Library/Logs/ozo/probe.log` (page, title,
Web MIDI ports) and a snapshot of each loaded page in the app's container:
`xcrun devicectl device copy from --device Antares --domain-type appDataContainer --domain-identifier io.viviv.ozo --source Library/Logs/ozo --destination <dir>`.
