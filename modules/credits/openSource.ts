// Open-source credits (open-source.json): one entry per outside project whose code ozo carries, for the visible
// credit under an engine, the Credits page and the Playground. Plain data, safe to import in the browser.
import data from './open-source.json';

export interface OpenSourceCredit {
  id: string;
  project: string;
  maker: string;
  author: string;
  licence: string;
  licenceText: string;
  /** The one-line credit shown in the UI. */
  credit: string;
  /** Source repository, without a scheme (e.g. github.com/owner/repo). */
  url: string;
  /** The maker's own site, without a scheme. */
  site?: string;
  commit?: string;
  parts: string[];
  /** Public engine names that carry this code. */
  usedBy: string[];
  /** A logo path, only when the project's terms allow it (none yet). */
  logo: string | null;
  logoNote?: string;
}

export const OPEN_SOURCE: readonly OpenSourceCredit[] = data.projects as OpenSourceCredit[];

/** The credits an engine (by public name) carries. */
export const creditsFor = (engine: string): OpenSourceCredit[] => OPEN_SOURCE.filter((c) => c.usedBy.includes(engine));
