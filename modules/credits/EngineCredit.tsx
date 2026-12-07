// The visible credit under an engine built on outside open-source code: the credit line, then the source and the
// maker's site. Text and links only (open-source.json says why there is no logo). Addresses are stored without a
// scheme; the full flavour (which may reach the internet) shows them as links, offline flavours as plain text.
import { TextLink } from 'maia-ui';
import { creditsFor } from './openSource';
import './credit.css';

function Address({ at, label }: { at: string; label: string }) {
  return __OZO_NET__ ? <TextLink href={`https://${at}`}>{label}</TextLink> : <span className="faint mono">{at}</span>;
}

export function EngineCredit({ engine, className }: { engine: string; className?: string }) {
  const list = creditsFor(engine);
  if (!list.length) return null;
  return (
    <>
      {list.map((c) => (
        <p key={c.id} className={className ?? 'engine-credit'}>
          {c.credit} <Address at={c.url} label="Source" />
          {c.site && <> · <Address at={c.site} label={c.site} /></>}
        </p>
      ))}
    </>
  );
}
