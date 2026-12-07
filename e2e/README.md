# Layout guard

Protects the Universal Keyboard page (Instruments, pipip, 1440 wide) so it never changes by accident. The layout is written
down in the voice-queue Parcel, "Reference: the Universal Keyboard layout". Chromium only, Reduce Motion on, no sound.

```
bun run setup          # once: installs Playwright and its Chromium
bun run guard          # checks the order of the blocks, then compares a screenshot (2% of pixels may differ)
bun run guard:update   # on purpose only: rewrites baseline/instruments-pipip-1440.png (look at it first)
```

It starts its own Vite on 5851 from this checkout, never someone else's dev server; set `OZO_URL` to point at another. Moving things (the background field, scopes,
meters) are hidden, not compared. The pad section starts folded, so the baseline shows only its slim "Pads" handle.
