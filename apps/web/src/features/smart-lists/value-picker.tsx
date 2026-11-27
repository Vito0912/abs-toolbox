import { useId, useState } from 'react';
import type { ValuePickerDraft, ValuePickerProps } from './types.js';

export function ValuePicker({
  value,
  options,
  references,
  label,
  disabled,
  onSelect,
}: ValuePickerProps) {
  const listId = useId();
  const [draft, setDraft] = useState<ValuePickerDraft | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const query = draft?.baseValue === value ? draft.query : value;
  const choices = references?.length
    ? references
    : options.map((name) => ({ name, id: undefined }));
  const matches = choices
    .filter((option) => option.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    .slice(0, 30);
  const active = Math.min(activeIndex, Math.max(0, matches.length - 1));
  function select(option: (typeof choices)[number]) {
    onSelect(option.name, option.id);
    setDraft(null);
    setOpen(false);
  }
  return (
    <div className="relative min-w-0 flex-1">
      <input
        className="rule-input w-full"
        role="combobox"
        disabled={disabled}
        aria-label={label}
        aria-controls={listId}
        aria-activedescendant={open && matches.length ? `${listId}-${active}` : undefined}
        value={query}
        placeholder={`Search ${label.toLowerCase()}…`}
        onFocus={() => {
          setDraft({ baseValue: value, query: value });
          setActiveIndex(0);
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          setDraft(null);
        }}
        onChange={(event) => {
          setDraft({ baseValue: value, query: event.target.value });
          setActiveIndex(0);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setOpen(false);
            setDraft(null);
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
            setActiveIndex(
              open
                ? Math.max(
                    0,
                    Math.min(matches.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)),
                  )
                : 0,
            );
          }
          if (event.key === 'Enter' && open && matches[active]) {
            event.preventDefault();
            select(matches[active]);
          }
        }}
        aria-expanded={open}
        aria-autocomplete="list"
      />
      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label={`${label} choices`}
          className="absolute z-10 mt-1 max-h-52 w-full overflow-auto rounded-lg border border-zinc-700 bg-zinc-900"
        >
          {matches.length ? (
            matches.map((option, index) => (
              <button
                key={option.id ?? option.name}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                type="button"
                className={`block w-full px-3 py-2 text-left text-sm hover:bg-zinc-800 ${index === active ? 'bg-zinc-800' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(option)}
              >
                {option.name}
                {option.id &&
                  choices.filter((choice) => choice.name === option.name).length > 1 && (
                    <span className="ml-2 text-xs text-zinc-400">{option.id}</span>
                  )}
              </button>
            ))
          ) : (
            <div className="px-3 py-2 text-sm text-zinc-500">No matching values</div>
          )}
        </div>
      )}
    </div>
  );
}
