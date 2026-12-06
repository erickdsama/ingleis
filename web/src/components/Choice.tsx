/** A list of big tappable answers with an optional "other" free-text field. */
export function Choice({
  options,
  value,
  onChange,
  multi = false,
  wide = false,
}: {
  options: { id: string; label: string; hint?: string }[];
  value: string[];
  onChange: (v: string[]) => void;
  multi?: boolean;
  wide?: boolean;
}) {
  const toggle = (id: string) => {
    if (!multi) return onChange([id]);
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  };
  return (
    <div className={wide ? "answers" : "chips"}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={`${wide ? "answer" : "chip"} ${value.includes(o.id) ? "on" : ""}`}
          onClick={() => toggle(o.id)}
        >
          <span>{o.label}</span>
          {wide && o.hint && <small>{o.hint}</small>}
        </button>
      ))}
    </div>
  );
}
