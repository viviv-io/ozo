// The instrument drop-down: every engine with its icon, its name and a one-line kind ("wawaw · Subtractive synth"),
// in the trigger and in the list, searchable and keyboard driven (maia-ui's IconSelect). The list's foot previews the
// engine the list is on: a bigger icon and its one-line description. `extra` adds entries ahead of the engines (Keys'
// built-in sounds), which have no icon.
import { IconSelect, type IconOption } from 'maia-ui';
import { EngineIcon } from '../../src/brand/engine-icons/EngineIcon';
import { INSTRUMENTS, type InstrumentDef } from './registry';
import './instruments.css';

export const instrumentOption = (i: InstrumentDef, prefix = ''): IconOption => ({
  value: `${prefix}${i.id}`, label: i.name, kind: i.subtitle, description: i.kind, icon: <EngineIcon engine={i.name} size={32} />,
});
export const instrumentOptions = (prefix = ''): IconOption[] => INSTRUMENTS.map((i) => instrumentOption(i, prefix));

export function InstrumentPicker({ label = 'Instrument', value, onChange, extra = [], prefix = '' }: {
  label?: string; value: string; onChange: (value: string) => void; extra?: readonly IconOption[]; prefix?: string;
}) {
  const options = [...extra, ...instrumentOptions(prefix)];
  return (
    <IconSelect label={label} value={value} options={options} onChange={onChange}
      preview={(o) => (
        <span className="ins-pick-preview">
          {o.icon && o.description ? <EngineIcon engine={o.label} size={48} /> : null}
          <span><strong>{o.label}</strong>{o.kind ? ` · ${o.kind}` : ''}{o.description ? <><br />{o.description}</> : null}</span>
        </span>
      )} />
  );
}
