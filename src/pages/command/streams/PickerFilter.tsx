// Compact typeahead field above a chip grid or station/look list. Same SearchField as Looks / Genre blend;
// Commands uses Combobox for free-text owner lines — this keeps the visual grid while narrowing it.
import { SearchField } from 'maia-ui';

export function PickerFilter({
  label,
  placeholder,
  value,
  onChange,
  shown,
  total,
  noun,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (q: string) => void;
  /** How many items the filter left visible (omit to hide the count). */
  shown?: number;
  total?: number;
  /** Singular noun for the empty message, e.g. "folof look". */
  noun?: string;
}) {
  const active = Boolean(value.trim());
  return (
    <div className="ck-filter">
      <SearchField label={label} placeholder={placeholder} value={value} onChange={onChange} />
      {active && shown !== undefined && total !== undefined && (
        <span className="dim">{shown} of {total}</span>
      )}
      {active && shown === 0 && noun && (
        <p className="dim ck-filter-empty">No {noun} matches “{value.trim()}”.</p>
      )}
    </div>
  );
}
