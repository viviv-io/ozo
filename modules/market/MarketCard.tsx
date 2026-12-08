// The storefront card and the detail panel for one plugin manifest. Three looks (the design pass `market-card`):
//   a  shelf     a compact row: glyph, name, one line, counts
//   b  specimen  a card led by the palindrome name, a port strip and counts (the suggested default)
//   c  faceplate a module faceplate: name up top, the ports drawn as jacks along the bottom
// The look is a data attribute on the page; the markup is the same, so a pick changes only market.css's default.
// maia-ui controls only (TileGrid holds the cards; Tabs, Table, Badge and buttons in the detail). Dark only.
import { useState } from 'react';
import { Badge, PillButton, PrimaryButton, StatusPill, TabPanel, Table, Tabs } from 'maia-ui';
import { Glyph } from '../../src/ui/glyphs';
import { popIconById } from '../pops/icons';
import { runsIn, type ManifestParam, type ManifestPort, type PluginManifest } from './manifest';

export type MarketLook = 'a' | 'b' | 'c';
export const MARKET_LOOKS: readonly { id: MarketLook; name: string; line: string }[] = [
  { id: 'a', name: 'Shelf', line: 'A compact row per plugin: glyph, name, one line, counts. The most on screen at once.' },
  { id: 'b', name: 'Specimen', line: 'A card led by the palindrome name, with a strip of port dots and the counts. Suggested default.' },
  { id: 'c', name: 'Faceplate', line: 'A module faceplate: the name up top and the ports drawn as jacks along the bottom.' },
];
export const DEFAULT_LOOK: MarketLook = 'b';

const KIND_LABEL: Record<PluginManifest['kind'], string> = { engine: 'Engine', effect: 'Effect', pop: 'Pop', node: 'Node' };
const KIND_GLYPH: Record<PluginManifest['kind'], string> = { engine: 'instruments', effect: 'wave', pop: 'grid', node: 'ring' };
/** An engine's own glyph; a plugin that opens as a pop shows that pop's icon (its own, else a generated one, modules/pops/icons.ts). */
const glyphOf = (m: PluginManifest) => (m.kind === 'engine' ? `engine:${m.name}` : (m.entry.pop && popIconById(m.entry.pop)) || KIND_GLYPH[m.kind]);

/** First-party items ship inside ozo, so they are always installed. */
export const isInstalled = (m: PluginManifest): boolean => m.publisher === 'ozo';

export const cardLabel = (m: PluginManifest): string => `${m.title}, ${KIND_LABEL[m.kind].toLowerCase()}. ${m.summary}`;

function PortDots({ ports }: { ports: readonly ManifestPort[] }) {
  return (
    <span className="mk-ports" aria-hidden="true">
      {ports.slice(0, 24).map((p) => <span key={p.id} className="mk-port" data-signal={p.signal} data-dir={p.dir} />)}
      {ports.length > 24 ? <span className="mk-port-more">+{ports.length - 24}</span> : null}
    </span>
  );
}

/** One card's content (TileGrid draws the tile around it). */
export function MarketCard({ m }: { m: PluginManifest }) {
  const sub = m.title.includes(' · ') ? m.title.split(' · ').slice(1).join(' · ') : m.family;
  return (
    <div className="mk-card">
      <span className="mk-glyph"><Glyph name={glyphOf(m)} size={22} /></span>
      <span className="mk-kind">{KIND_LABEL[m.kind]} · {m.family}</span>
      <span className="mk-name">{m.name}</span>
      <span className="mk-sub">{sub}</span>
      <span className="mk-line">{m.summary}</span>
      <span className="mk-counts">
        <span>{m.params.length} params</span>
        <span>{m.presets.length} presets</span>
        <span>{m.ports.length} ports</span>
      </span>
      <PortDots ports={m.ports} />
    </div>
  );
}

type Tab = 'params' | 'presets' | 'ports' | 'credits' | 'manifest';

const range = (p: ManifestParam): string =>
  p.options ? p.options.join(', ') : `${+p.min.toFixed(4)} to ${+p.max.toFixed(4)}${p.unit ? ` ${p.unit}` : ''}`;
const dflt = (p: ManifestParam): string => (p.options ? p.options[p.default] ?? String(p.default) : `${+p.default.toFixed(4)}${p.unit ? ` ${p.unit}` : ''}`);

export interface MarketDetailProps {
  m: PluginManifest;
  onOpenPop?: (id: string) => void;
  onOpenRoute?: (route: string) => void;
}

/** The detail panel: what it is, what it may touch, and every param, preset, port and credit. */
export function MarketDetail({ m, onOpenPop, onOpenRoute }: MarketDetailProps) {
  const [tab, setTab] = useState<Tab>('params');
  const tabs = [
    { value: 'params' as const, label: 'Params', meta: m.params.length },
    { value: 'presets' as const, label: 'Presets', meta: m.presets.length },
    { value: 'ports' as const, label: 'Ports', meta: m.ports.length },
    { value: 'credits' as const, label: 'Credits', meta: m.credits.length },
    { value: 'manifest' as const, label: 'Manifest' },
  ];
  const id = `mk-${m.id.replace(/\./g, '-')}`;
  return (
    <article className="mk-detail" aria-label={`${m.title} details`}>
      <header className="mk-detail-head">
        <span className="mk-glyph"><Glyph name={glyphOf(m)} size={28} /></span>
        <div>
          <p className="mk-kind">{KIND_LABEL[m.kind]} · {m.family}</p>
          <h2 className="mk-detail-name">{m.title}</h2>
        </div>
      </header>
      <p className="mk-detail-line">{m.summary}</p>
      <div className="mk-badges">
        {isInstalled(m) ? <StatusPill on>Installed</StatusPill> : <StatusPill>Not installed</StatusPill>}
        <Badge tone="ours">{m.format === 'ozo-native' ? 'Built into ozo' : m.format}</Badge>
        <Badge>v{m.version}</Badge>
        <Badge variant="outline">{runsIn(m.format) === 'page' ? 'Runs in the page' : 'Needs the native host'}</Badge>
      </div>
      <div className="mk-caps" aria-label="What it may use">
        <span className="mk-caps-head">May use</span>
        {m.capabilities.map((c) => <Badge key={c} tone={c === 'network' ? 'warn' : c === 'microphone' ? 'info' : 'neutral'} variant="outline">{c}</Badge>)}
        {!m.capabilities.includes('network') ? <span className="mk-caps-note">No network</span> : null}
      </div>
      <div className="mk-actions">
        {m.entry.pop && isInstalled(m) && onOpenPop ? <PrimaryButton size="sm" onClick={() => onOpenPop(m.entry.pop!)}>Open as pop</PrimaryButton> : null}
        {m.entry.route && onOpenRoute ? <PillButton size="sm" onClick={() => onOpenRoute(m.entry.route!)}>Open in Instruments</PillButton> : null}
      </div>
      <Tabs label={`${m.name} details`} id={id} value={tab} tabs={tabs} onChange={setTab} />
      <TabPanel id={id} value={tab}>
        {tab === 'params' ? (
          <Table label={`${m.name} params`} rows={m.params} rowKey={(p) => p.id} empty="No params declared in code yet."
            columns={[
              { key: 'label', label: 'Param', render: (p) => <span title={p.id}>{p.label}</span> },
              { key: 'group', label: 'Group' },
              { key: 'range', label: 'Range', render: range, truncate: true },
              { key: 'default', label: 'Default', render: dflt, numeric: true, align: 'end' },
            ]} />
        ) : tab === 'presets' ? (
          <Table label={`${m.name} presets`} rows={m.presets} rowKey={(p) => p.name} empty="No presets in code yet."
            columns={[
              { key: 'name', label: 'Preset' },
              { key: 'tags', label: 'Tags', render: (p) => (p.tags ?? []).join(', ') },
              { key: 'values', label: 'Sets', render: (p) => `${Object.keys(p.values).length} values`, numeric: true, align: 'end' },
            ]} />
        ) : tab === 'ports' ? (
          <Table label={`${m.name} ports`} rows={m.ports} rowKey={(p) => p.id} empty="No ports."
            columns={[
              { key: 'label', label: 'Port', render: (p) => <span className="mk-port-row"><span className="mk-port" data-signal={p.signal} data-dir={p.dir} aria-hidden="true" />{p.label}</span> },
              { key: 'dir', label: 'Way', render: (p) => (p.dir === 'in' ? 'In' : 'Out') },
              { key: 'signal', label: 'Signal', render: (p) => `${p.signal}${p.poly ? ', poly' : ''}` },
              { key: 'param', label: 'Moves', render: (p) => p.param ?? '' },
            ]} />
        ) : tab === 'credits' ? (
          <ul className="mk-credits">
            {m.credits.map((c, i) => (
              <li key={i}><span className="mk-credit-role">{c.role}</span> {c.name}{c.licence ? <> · <Badge>{c.licence}</Badge></> : null}{c.url ? <span className="mk-credit-url"> {c.url}</span> : null}</li>
            ))}
            <li><span className="mk-credit-role">licence</span> {m.licence === 'LicenseRef-ozo-private' ? 'ozo (closed for now)' : m.licence}</li>
          </ul>
        ) : (
          <dl className="mk-manifest">
            <dt>Id</dt><dd><code>{m.id}</code></dd>
            <dt>Format</dt><dd>{m.format}</dd>
            <dt>Channel</dt><dd>{m.channel}</dd>
            <dt>Code</dt><dd><code>{m.entry.module}</code></dd>
            <dt>Hash</dt><dd><code className="mk-hash">{m.hash}</code></dd>
            {m.gaps.length ? <><dt>Not declared yet</dt><dd><ul>{m.gaps.map((g) => <li key={g}>{g}</li>)}</ul></dd></> : null}
          </dl>
        )}
      </TabPanel>
    </article>
  );
}
