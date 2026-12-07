// Credits: every look in Holo's library and every engine shader, with its maker, licence and source, from the
// arsenal's credits.json (the registry refuses any look without a credit or with a licence outside its allowed list).
import { ALLOWED_LICENCES, allCredits, engineCredits, get } from 'holo-arsenal';
import { plainText as plain } from '../../ui/arsenal';
import { OursBadge } from './Library';
import { GlassCard, Table } from 'maia-ui';
import BRAND from '../../../brand.json';

export function Credits() {
  const looks = allCredits().filter((c) => get(c.id));
  const ours = looks.filter((c) => c.licence === 'original').length;
  return (
    <section aria-label="Credits" className="holo-stack">
      <p className="holo-note">{looks.length} looks: {ours} original (shown with the viviv mark), {looks.length - ours} under open licences (shown with their credit line). Allowed licences: {ALLOWED_LICENCES.join(', ')}. Nothing unlicensed, no Shadertoy default (CC BY-NC-SA), nothing "free for personal use".</p>
      <GlassCard variant="panel" className="holo-table-card">
        <h3>Looks</h3>
        <Table label="Looks" rows={looks} rowKey={(c) => c.id} stickyHeader={false} columns={[
          { key: 'look', label: 'Look', render: (c) => <><strong>{get(c.id)?.name ?? c.id}</strong><div className="faint mono">{c.id}</div></> },
          { key: 'status', label: 'Status' },
          { key: 'licence', label: 'Licence', render: (c) => c.licence === 'original' ? <OursBadge /> : c.licence },
          { key: 'author', label: 'Maker' },
          { key: 'source', label: 'Source', render: (c) => <>{c.source}{c.url ? <div className="faint mono">{plain(c.url)}</div> : null}{c.notes ? <div className="faint">{c.notes}</div> : null}</> },
        ]} />
      </GlassCard>
      <GlassCard variant="panel" className="holo-table-card">
        <h3>Engine shaders</h3>
        <Table label="Engine shaders" rows={engineCredits()} rowKey={(c) => c.id} stickyHeader={false} columns={[
          { key: 'id', label: 'Part', render: (c) => <span className="mono">{c.id}</span> },
          { key: 'status', label: 'Status' },
          { key: 'licence', label: 'Licence' },
          { key: 'author', label: 'Maker' },
          { key: 'source', label: 'Source', render: (c) => <>{c.source}{c.url ? <div className="faint mono">{plain(c.url)}</div> : null}</> },
        ]} />
      </GlassCard>
      <p className="holo-note">Holo is part of {BRAND.name}, made by viviv.</p>
    </section>
  );
}
