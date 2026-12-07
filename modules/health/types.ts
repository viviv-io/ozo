// Health (dev build only, #/command/health): the shapes GET /api/health/all returns. Only what is here leaves the server.
// No file contents, no secret values: ports, up/down, timings, counts, branch names, commit subjects and Keychain *names*.

export interface ServiceCfg { id: string; name: string; group?: string; port: number; path?: string; tcp?: boolean; optional?: boolean; login?: string; /** false: never served on the tailnet (ts-serve.sh skips it; no phone link). */ tailnet?: boolean }
export interface RepoCfg { name: string; path: string; side?: string }
export interface DiskCfg { name: string; path: string; optional?: boolean }
export interface LoginCfg { label: string; name: string }
export interface HealthCfg {
  services?: ServiceCfg[];
  designPass?: { match: string; pattern: string };
  loginItems?: LoginCfg[];
  repos?: RepoCfg[];
  disks?: DiskCfg[];
  backups?: { dir: string; warnDays?: number };
  waiting?: { file: string; column?: string; prefix?: string };
}

/** up: answered HTTP (or TCP connect when the service is not HTTP). ms: time to the answer. */
export interface ServiceState { id: string; name: string; group: string; port: number; url: string; up: boolean; ms: number | null; status?: number; how: 'http' | 'tcp'; optional: boolean; login?: string; note?: string; tailnet?: boolean }
export interface DesignPassState { port: number; pass: string; url: string }
export interface LoginState { label: string; name: string; loaded: boolean; state: string; pid: number | null; lastExit: string | null }
export interface Commit { hash: string; at: number; subject: string }
export interface RepoState { name: string; path: string; side: string; ok: boolean; branch: string; dirty: number; ahead: number | null; behind: number | null; commits: Commit[]; error?: string }
export interface DiskState { name: string; path: string; ok: boolean; freeGB: number; totalGB: number; usedPct: number; error?: string }
export interface KeychainState { what: string; service: string; present: boolean | null }
export interface BackupState { dir: string; ok: boolean; latest: string | null; ageHours: number | null; warnDays: number }
export interface WaitingState { ok: boolean; count: number; file: string }

export interface Health {
  at: number;
  /** Every non-optional service up, every login item running, no failed repo, backup fresh. */
  ok: boolean;
  /** Plain-words list of what is wrong, for the card and the VS Code view. */
  problems: string[];
  config: string;
  services: ServiceState[];
  designPass: DesignPassState[];
  loginItems: LoginState[];
  repos: RepoState[];
  disks: DiskState[];
  keychain: KeychainState[];
  backup: BackupState | null;
  waiting: WaitingState | null;
}
