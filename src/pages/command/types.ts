// The shape of /api/privacy (modules/privacy): Umbra's audits, matches already cut to four characters.
export interface Counts { block: number; warn: number }
export interface Finding { category: string; level: 'block' | 'warn'; rule: string; file: string; line: number; match: string; why: string }
export interface Target { target: string; block: number; warn: number; counts: Record<string, Counts>; notes: string[]; lists: string[]; seconds?: number; findings: Finding[] }
export interface Summary { name: string; md: string | null; json: string | null; started: string; mtime: number; block: number; warn: number; targets: { target: string; block: number; warn: number }[] }
export interface Overview { dir: string; audits: Summary[]; latest: (Summary & { detail: Target[] }) | null; command: string | null }
export const reportUrl = (name: string) => `/api/privacy/report?name=${encodeURIComponent(name)}`;
