// The recorder formats (kept apart from the engine so tests can import them without a browser).
/** The recorder formats to try, best first: H.264/AAC in MP4 (ffmpeg can copy the video), then WebM. */
export const MIMES = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.4d0028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
export const pickMime = (ok: (m: string) => boolean, prefer: 'mp4' | 'webm' | null = null) => (prefer ? MIMES.filter((m) => m.includes(prefer)) : MIMES).find(ok) ?? MIMES.find(ok) ?? '';

