/**
 * Re-export drum GM map for pipe injectors.
 * Engine owns the authoritative map (modules/synths/drums/gm.ts).
 */
export { GM_NOTES, VOICE_NOTE, gmVoice } from '../../../synths/drums/gm';
export { VOICE_IDS } from '../../../synths/drums/params';
export type { VoiceId } from '../../../synths/drums/processor.js';
