// __OZO_SHARED__ (the shared studio build, modules/ozo-studio) for code that runs outside Vite too: tests run the
// source without Vite's define, so there the flag reads as false. In builds the bare name is replaced at compile time,
// so this line never decides anything there. Import it (for its effect) before reading __OZO_SHARED__.
(globalThis as { __OZO_SHARED__?: boolean }).__OZO_SHARED__ ??= false;
export {};
