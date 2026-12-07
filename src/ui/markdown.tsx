// A small Markdown renderer for the project's docs: headings (with ids), paragraphs, lists, tables, code, quotes,
// links, bold, italic and inline code. Enough for Docs/*.md; no HTML passes through.
import type { ReactNode } from 'react';
import '../flavour';

const remote = (h: string) => /^https?:\/\//i.test(h) && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(h);

export const slug = (s: string) => s.toLowerCase().replace(/[`*_]/g, '').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-');

function inline(text: string, key = 0): ReactNode[] {
  const out: ReactNode[] = []; let rest = text, k = key;
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(\[[^\]]+\]\([^)\s]+\))|(https?:\/\/[^\s)]+)/;
  while (rest) {
    const m = re.exec(rest);
    if (!m) { out.push(rest); break; }
    if (m.index) out.push(rest.slice(0, m.index));
    const t = m[0];
    if (m[1]) out.push(<code key={k++}>{t.slice(1, -1)}</code>);
    else if (m[2]) out.push(<b key={k++}>{inline(t.slice(2, -2), k * 100)}</b>);
    else if (m[3]) out.push(<i key={k++}>{inline(t.slice(1, -1), k * 100)}</i>);
    else if (m[4]) {
      const [, label, href] = /\[([^\]]+)\]\(([^)]+)\)/.exec(t)!;
      // Offline builds never open internet pages: an outside link shows as text.
      if (!__OZO_NET__ && remote(href)) out.push(<span key={k++} className="link-off" title="An internet link (not in this build)">{inline(label, k * 100)}</span>);
      else out.push(<a key={k++} href={href.endsWith('.md') ? `#/docs?d=${href.split('/').pop()!.replace('.md', '').toLowerCase()}` : href} target={href.startsWith('http') ? '_blank' : undefined} rel="noreferrer">{inline(label, k * 100)}</a>);
    }
    else if (!__OZO_NET__ && remote(t)) out.push(<span key={k++} className="link-off">{t}</span>);
    else out.push(<a key={k++} href={t} target="_blank" rel="noreferrer">{t}</a>);
    rest = rest.slice(m.index + t.length);
  }
  return out;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.split('\n'), out: ReactNode[] = [];
  let i = 0, k = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) { const buf: string[] = []; i++; while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]); i++; out.push(<pre key={k++}><code>{buf.join('\n')}</code></pre>); continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(l);
    if (h) { const T = `h${h[1].length}` as 'h1'; out.push(<T key={k++} id={slug(h[2])}>{inline(h[2])}</T>); i++; continue; }
    if (/^\s*\|/.test(l) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      const row = (s: string) => s.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = row(l); i += 2; const body: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) body.push(row(lines[i++]));
      out.push(<table key={k++}><thead><tr>{head.map((c, j) => <th key={j}>{inline(c)}</th>)}</tr></thead><tbody>{body.map((r, j) => <tr key={j}>{r.map((c, n) => <td key={n}>{inline(c)}</td>)}</tr>)}</tbody></table>);
      continue;
    }
    if (/^>\s?/.test(l)) { const buf: string[] = []; while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, '')); out.push(<blockquote key={k++}>{inline(buf.join(' '))}</blockquote>); continue; }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l); const items: string[] = [];
      while (i < lines.length && (/^\s*([-*]|\d+\.)\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        if (/^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, '')); else items[items.length - 1] += ' ' + lines[i].trim();
        i++;
      }
      const L = ordered ? 'ol' : 'ul';
      out.push(<L key={k++}>{items.map((t, j) => { const c = /^\[( |x|~)\]\s*/.exec(t); return <li key={j}>{c ? <span className="mono">{c[0].trim()} </span> : null}{inline(c ? t.slice(c[0].length) : t)}</li>; })}</L>);
      continue;
    }
    if (/^---+\s*$/.test(l)) { out.push(<hr key={k++} />); i++; continue; }
    if (!l.trim()) { i++; continue; }
    const buf: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|>|\s*([-*]|\d+\.)\s|\s*\|)/.test(lines[i])) buf.push(lines[i++]);
    if (!buf.length) { buf.push(lines[i++]); }
    out.push(<p key={k++}>{inline(buf.join(' '))}</p>);
  }
  return <div className="md">{out}</div>;
}
export const outline = (text: string) => [...text.matchAll(/^(#{2,3})\s+(.*)$/gm)].map((m) => ({ level: m[1].length, title: m[2].replace(/[`*_]/g, ''), id: slug(m[2]) }));
