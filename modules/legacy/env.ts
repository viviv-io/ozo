// Side-effect import for entry points: old AVA_* environment variables still work, as OZO_* (see names.ts).
import { adoptLegacyEnv } from './names';

adoptLegacyEnv();
