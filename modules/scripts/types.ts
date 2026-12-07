// Scripts (dev build only, #/command/scripts): the shapes /api/scripts returns. Only what is here leaves the server.

export type Access = 'read' | 'make' | 'suggest' | 'owner';
export interface UsageView { cmd: string; note: string; access: Access; /** What Copy puts on the clipboard: the command from the repo's folder. */ copy: string }
export interface RunView { id: string; label: string; /** The exact command, for showing (paths shortened to ~). */ cmd: string }
export interface ScriptView {
  id: string; name: string; group: string; what: string;
  usage: UsageView[]; args: { name: string; what: string }[]; outputs: string;
  access: Access; needs_you: string[]; repo: string; repoTitle: string; path: string;
  runs_on: string; model?: string; tools: string[];
  /** Read-only commands the page may run; empty means copy only. */
  run: RunView[];
  exists: boolean;
}
export interface GroupView { id: string; title: string; line: string }
export interface Scripts { file: string; groups: GroupView[]; scripts: ScriptView[]; problems: string[] }
/** One line of a run's stream (application/x-ndjson): output lines, then one end event. */
export type RunEvent = { line: string } | { end: number | null; ms: number; timedOut?: boolean; withheld?: number };
