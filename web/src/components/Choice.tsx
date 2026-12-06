import { Icon } from "./ui";

/** Tappable answers. Chips for short options; `wide` gives big rows with a title and a hint.
 * An option with id "other" is the "something else" chip (yellow until picked). */
export function Choice({
  options,
  value,
  onChange,
  multi = false,
  wide = false,
  small = false,
}: {
  options: { id: string; label: string; hint?: string }[];
  value: string[];
  onChange: (v: string[]) => void;
  multi?: boolean;
  wide?: boolean;
  small?: boolean;
}) {
  const toggle = (id: string) => {
    if (!multi) return onChange([id]);
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  };
  if (wide)
    return (
      <div className="answers">
        {options.map((o) => {
          const on = value.includes(o.id);
          return (
            <button key={o.id} type="button" className={`answer ${on ? "on" : ""}`} onClick={() => toggle(o.id)} aria-pressed={on}>
              <span className="answer-text">
                <span className="answer-title">{o.label}</span>
                {o.hint && <small>{o.hint}</small>}
              </span>
              {on && (
                <span className="check">
                  <Icon name="check" size={14} stroke={3} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  return (
    <div className="chips">
      {options.map((o) => {
        const on = value.includes(o.id);
        return (
          <button
            key={o.id}
            type="button"
            className={`chip ${small ? "small" : ""} ${on ? "on" : o.id === "other" ? "other" : ""}`}
            onClick={() => toggle(o.id)}
            aria-pressed={on}
          >
            {on && "✓ "}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
