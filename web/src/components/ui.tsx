/** Building blocks of the "Tarjetas" look: speech-bubble mascots, round icon buttons, pill CTAs,
 * the step bar and the bottom navigation. Sizes and colors follow the approved canvas (rows G-J). */
import type { ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { t } from "../lib/i18n";

export const C = {
  bg: "#1C1C1C",
  surface: "#2A2A2A",
  muted: "#9A9A9A",
  coral: "#F47B6B",
  periwinkle: "#706DFF",
  mustard: "#F7C84B",
  aqua: "#BDEDEA",
  white: "#FFFFFF",
};

type Mood = "smile" | "oh" | "wow" | "calm";

/** The speech-bubble character. `mood` changes the mouth. */
export function Mascot({
  color = C.aqua,
  size = 96,
  rotate = 0,
  mood = "smile",
  dim = false,
}: {
  color?: string;
  size?: number;
  rotate?: number;
  mood?: Mood;
  dim?: boolean;
}) {
  const ink = dim ? "#6E8C89" : C.bg;
  return (
    <svg width={size} height={(size * 110) / 120} viewBox="0 0 120 110" style={{ transform: `rotate(${rotate}deg)`, flexShrink: 0 }} aria-hidden="true">
      <path
        d="M60 8c28 0 50 18 50 42s-22 42-50 42c-6 0-12-1-17-3L20 102l7-21C16 73 10 62 10 50 10 26 32 8 60 8z"
        fill={color}
        stroke={ink}
        strokeWidth="4"
        strokeLinejoin="round"
      />
      <circle cx="44" cy="44" r="9" fill={C.white} stroke={ink} strokeWidth="3.5" />
      <circle cx="46" cy="46" r="4" fill={ink} />
      <circle cx="76" cy="44" r="9" fill={C.white} stroke={ink} strokeWidth="3.5" />
      <circle cx="78" cy="46" r="4" fill={ink} />
      {mood === "smile" && <path d="M48 62q12 11 24 0" fill="none" stroke={ink} strokeWidth="4" strokeLinecap="round" />}
      {mood === "calm" && <path d="M50 64q10 6 20 0" fill="none" stroke={ink} strokeWidth="4" strokeLinecap="round" />}
      {mood === "oh" && <circle cx="60" cy="64" r="6" fill={ink} />}
      {mood === "wow" && (
        <>
          <ellipse cx="60" cy="64" rx="9" ry="7" fill={ink} />
          <ellipse cx="60" cy="67" rx="5" ry="3" fill={C.coral} />
        </>
      )}
      <path d="M30 30q4-6 10-6M80 24q6 0 10 6" fill="none" stroke={ink} strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}

const PATHS: Record<string, ReactNode> = {
  arrow: <path d="M7 17L17 7M8 7h9v9" />,
  back: <path d="M19 12H5M11 6l-6 6 6 6" />,
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </>
  ),
  home: <path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" />,
  talk: <path d="M4 5h16v11H9l-5 4z" />,
  review: <path d="M4 12a8 8 0 1 0 3-6.3M4 4v4h4" />,
  stats: <path d="M4 19l5-6 4 3 7-9" />,
  pause: <path d="M9 5v14M15 5v14" />,
  play: <path d="M8 5l11 7-11 7z" />,
  hand: <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6.5 7-3 0-4.5-1.5-6-4L3.5 12a1.6 1.6 0 0 1 2.6-1.8L8 13" />,
  check: <path d="M5 12l5 5 9-10" />,
  plus: <path d="M12 5v14M5 12h14" />,
};

export function Icon({ name, size = 18, stroke = 2.2 }: { name: keyof typeof PATHS | string; size?: number; stroke?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

/** Round icon button (white by default). Renders a Link when `to` is given. */
export function Round({
  icon,
  to,
  onClick,
  size = 44,
  tone = "white",
  label,
}: {
  icon: string;
  to?: string;
  onClick?: () => void;
  size?: number;
  tone?: "white" | "dark" | "coral";
  label?: string;
}) {
  const cls = `round ${tone}`;
  const style = { width: size, height: size };
  if (to) return <Link to={to} className={cls} style={style} aria-label={label}><Icon name={icon} size={size > 40 ? 18 : 16} stroke={2.4} /></Link>;
  if (onClick) return <button type="button" className={cls} style={style} onClick={onClick} aria-label={label}><Icon name={icon} size={size > 40 ? 18 : 16} stroke={2.4} /></button>;
  return <span className={cls} style={style} aria-hidden="true"><Icon name={icon} size={size > 40 ? 18 : 16} stroke={2.4} /></span>;
}

/** Big pill call to action with a round icon at the end. */
export function Cta({
  children,
  onClick,
  to,
  tone = "white",
  icon = "arrow",
  disabled,
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  to?: string;
  tone?: "white" | "coral" | "dark";
  icon?: string | null;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  const inner = (
    <>
      <span>{children}</span>
      {icon && (
        <span className="cta-icon">
          <Icon name={icon} size={icon === "mic" ? 22 : 16} stroke={icon === "mic" ? 2.2 : 2.4} />
        </span>
      )}
    </>
  );
  if (to) return <Link to={to} className={`cta ${tone}`}>{inner}</Link>;
  return (
    <button type={type} className={`cta ${tone} ${icon ? "" : "center"}`} onClick={onClick} disabled={disabled}>
      {inner}
    </button>
  );
}

export function Steps({ step, total }: { step: number; total: number }) {
  return (
    <div className="steps">
      <span className="mono muted">{step} / {total}</span>
      <span className="bars">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={i < step ? "on" : ""} />
        ))}
      </span>
    </div>
  );
}

/** A pill with a colored dot: LIVE, levels, tags. */
export function Tag({ dot, children, light = false }: { dot?: string; children: ReactNode; light?: boolean }) {
  return (
    <span className={`tag ${light ? "on-light" : ""}`}>
      {dot && <span className="dot" style={{ background: dot }} />}
      {children}
    </span>
  );
}

/** Screen title. Tab screens use the bottom nav to move around, so there is no back button unless one is asked for. */
export function TopTitle({ title, back, right }: { title: string; back?: string; right?: ReactNode }) {
  return (
    <div className="top-title">
      {back && <Round icon="back" to={back} label={t("Atrás", "Back")} />}
      <h1 className="h-lg">{title}</h1>
      {right && <span style={{ marginLeft: "auto" }}>{right}</span>}
    </div>
  );
}

export function BottomNav() {
  const items = [
    { to: "/", icon: "home", label: t("Inicio", "Home") },
    { to: "/practicar", icon: "talk", label: t("Practicar", "Practice") },
    { to: "/repaso", icon: "review", label: t("Repaso", "Review") },
    { to: "/historial", icon: "stats", label: t("Progreso", "Progress") },
  ];
  // Skills and grammar tips live under Progreso.
  const { pathname } = useLocation();
  const section = /^\/(habilidades|tips)(\/|$)/.test(pathname) ? "/historial" : pathname === "/plan" ? "/" : pathname.startsWith("/practicar/") || pathname.startsWith("/junta/") ? "/practicar" : null;
  return (
    <nav className="bottom-nav">
      {items.map((it) => (
        <NavLink key={it.to} to={it.to} end aria-label={it.label} className={({ isActive }) => (isActive || section === it.to ? "on" : "")}>
          <Icon name={it.icon} size={22} stroke={2} />
        </NavLink>
      ))}
    </nav>
  );
}
