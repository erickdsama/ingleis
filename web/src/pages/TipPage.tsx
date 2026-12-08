import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Navigate, useParams } from "react-router-dom";
import { api, type SkillDetail } from "../api/client";
import { BottomNav, C, Cta, Icon, Mascot, Tag } from "../components/ui";
import { t } from "../lib/i18n";
import { tipById } from "../lib/tips";
import { when } from "../lib/when";
import "../skills.css";

/** "**word**" → bold. */
function rich(text: string): ReactNode {
  return text.split("**").map((part, i) => (i % 2 ? <b key={i}>{part}</b> : <Fragment key={i}>{part}</Fragment>));
}

function Timeline() {
  return (
    <svg viewBox="0 0 300 64" width="100%" height="64" aria-hidden="true" style={{ fontFamily: "var(--mono)" }}>
      <text x="14" y="14" fontSize="11" fill={C.bg}>2022 = since</text>
      <text x="262" y="14" fontSize="11" fill={C.bg}>{t("hoy", "now")}</text>
      <line x1="10" y1="30" x2="282" y2="30" stroke={C.bg} strokeWidth="2.5" />
      <path d="M282 24l10 6-10 6z" fill={C.bg} />
      <circle cx="60" cy="30" r="7" fill={C.bg} />
      <line x1="60" y1="44" x2="270" y2="44" stroke={C.bg} strokeWidth="2.5" strokeDasharray="3 4" />
      <text x="128" y="60" fontSize="11" fill={C.bg}>3 years = for</text>
    </svg>
  );
}

/** One quick grammar rule: the contrast, examples (with your own slip when there is one), the trap. */
export default function TipPage() {
  const { id = "" } = useParams();
  const tip = tipById(id);
  const [mine, setMine] = useState<{ said: string; date: string } | null>(null);

  useEffect(() => {
    setMine(null);
    if (!tip) return;
    Promise.all(tip.skills.map((k) => api<SkillDetail>(`/v1/skills/${k}`).catch(() => null))).then((all) => {
      const s = all.flatMap((d) => d?.sentences ?? []).filter((x) => x.status === "active").sort((a, b) => b.date.localeCompare(a.date))[0];
      if (s) setMine({ said: s.said, date: s.date });
    });
  }, [tip]);

  if (!tip) return <Navigate to="/tips" replace />;

  const examples = mine ? [...tip.examples.filter((e) => e.ok), { ok: false, text: mine.said, mine: true }] : tip.examples;

  return (
    <main className="screen">
      <div className="kicker">
        <span className="mono muted">{t("Gramática rápida · 1 min", "Quick grammar · 1 min")}</span>
        <Tag dot={C.mustard}>{tip.cefr}</Tag>
      </div>
      <h1 className="h-lg" style={{ fontSize: 42 }}>{tip.title}</h1>
      <div className={`card ${tip.color}`} style={{ borderRadius: 30, padding: 18, gap: 10 }}>
        {tip.timeline && <Timeline />}
        <div className="pair">
          {tip.pair.map((p) => (
            <span key={p.t}>
              <b>{p.t}</b>
              <small>{p.s}</small>
            </span>
          ))}
        </div>
        {tip.rules?.map((r) => (
          <p key={r} style={{ fontSize: 14 }}>{rich(r)}</p>
        ))}
      </div>
      <div className="card surface" style={{ gap: 10 }}>
        <span className="mono muted">{t("Ejemplos", "Examples")}</span>
        {examples.map((e, i) => (
          <span key={i} className="example">
            <span className={`mark ${e.ok ? "ok" : "no"}`}>
              <Icon name={e.ok ? "check" : "plus"} size={12} stroke={3} />
            </span>
            <span>
              {e.ok ? rich(e.text) : <s>{e.text.replace(/\*\*/g, "")}</s>}
              {"mine" in e && mine && (
                <span className="mono muted" style={{ display: "block", fontSize: 10.5, marginTop: 3 }}>
                  {t("Lo dijiste", "You said it")} {mine.date >= new Date(Date.now() - 2 * 86_400_000).toISOString() ? when(mine.date) : t(`el ${when(mine.date)}`, `on ${when(mine.date)}`)}
                </span>
              )}
            </span>
          </span>
        ))}
      </div>
      <div className="card coral" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono">{t("La trampa", "The trap")}</span>
          <p style={{ fontSize: 15 }}>{rich(tip.trap)}</p>
        </span>
        <Mascot color={C.aqua} size={64} mood="oh" />
      </div>
      <Cta to={`/tips/${tip.id}/drill`} icon="mic">
        {t("Practicar · 3 min", "Practice · 3 min")}
      </Cta>
      <BottomNav />
    </main>
  );
}
