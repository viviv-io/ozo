// The command palette, headless: a command is data plus a handler, so the palette (and any agent) lists and runs the same commands.
// Adapted from the author's earlier private project. Pure: no app imports.

export interface Choice { id: string; title: string; subtitle?: string; keywords?: string[] }
export interface Command {
  id: string; title: string; area: string; keywords?: string[]; subtitle?: string;
  /** A pick list; run then gets the chosen id. */
  pick?: () => Promise<Choice[]> | Choice[];
  run: (choice?: string) => Promise<unknown> | unknown;
  /** Only reads. Left out means it changes things. */
  reads?: true;
  /** Needs a form the palette can't give (a file, several values): the page opens it instead of running. */
  form?: string;
  /** What it needs: script, local, cloud or paid (modules/runs-on). */
  runsOn?: string;
}
export type CommandInfo = Omit<Command, 'pick' | 'run'> & { picks: boolean };

const words = (c: { title: string; keywords?: string[]; subtitle?: string; area?: string }) => [c.title, c.subtitle ?? '', c.area ?? '', ...(c.keywords ?? [])].join(' ').toLowerCase();

/** Every word typed must start a word of the title, subtitle, area or keywords. Title matches rank first. */
export function searchIn<T extends { title: string; keywords?: string[]; subtitle?: string; area?: string }>(list: T[], q: string): T[] {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return list;
  const hit = (text: string) => terms.every((t) => text.split(/[^a-z0-9]+/).some((w) => w.startsWith(t)));
  return list.filter((c) => hit(words(c)))
    .sort((a, b) => Number(hit(b.title.toLowerCase())) - Number(hit(a.title.toLowerCase())) || a.title.localeCompare(b.title));
}

export function createPalette() {
  const commands = new Map<string, Command>();
  const info = ({ pick, run, ...i }: Command): CommandInfo => ({ ...i, picks: Boolean(pick) });

  function register(list: Command[]): void {
    for (const c of list) {
      if (commands.has(c.id)) throw new Error(`palette command registered twice: ${c.id}`);
      commands.set(c.id, c);
    }
  }
  const replace = (prefix: string, list: Command[]) => { for (const id of [...commands.keys()]) if (id.startsWith(prefix)) commands.delete(id); register(list); };
  const search = (q: string): CommandInfo[] => searchIn([...commands.values()], q).map(info);
  const all = (): CommandInfo[] => [...commands.values()].map(info);
  async function choices(id: string): Promise<Choice[] | null> { const c = commands.get(id); return c?.pick ? c.pick() : null; }

  async function runCommand(id: string, choice?: string): Promise<{ ok: true; result: unknown } | { ok: false; error: string }> {
    const c = commands.get(id);
    if (!c) return { ok: false, error: `No command ${id}` };
    if (c.form) return { ok: false, error: `${c.title} opens its form on the page` };
    if (c.pick && !choice) return { ok: false, error: `${c.title} needs a choice` };
    if (c.pick && choice && !(await c.pick()).some((x) => x.id === choice)) return { ok: false, error: `${choice} is not one of ${c.title}'s choices` };
    try { return { ok: true, result: await c.run(choice) }; } catch (e) { return { ok: false, error: (e as Error).message || `${c.title} did not work` }; }
  }
  return { register, replace, search, all, choices, runCommand };
}
export type Palette = ReturnType<typeof createPalette>;
