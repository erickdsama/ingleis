import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { api, type PracticeSession, type SkillDetail } from "../api/client";
import { BottomNav, C, Cta, Icon, Mascot, Tag } from "../components/ui";
import { TIP_BY_ID } from "../lib/tips";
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
      <text x="268" y="14" fontSize="11" fill={C.bg}>hoy</text>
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
  const nav = useNavigate();
  const tip = TIP_BY_ID[id];
  const [mine, setMine] = useState<{ said: string; date: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setMine(null);
    if (!tip) return;
    Promise.all(tip.skills.map((k) => api<SkillDetail>(`/v1/skills/${k}`).catch(() => null))).then((all) => {
      const s = all.flatMap((d) => d?.sentences ?? []).filter((x) => x.status === "active").sort((a, b) => b.date.localeCompare(a.date))[0];
      if (s) setMine({ said: s.said, date: s.date });
    });
  }, [tip]);

  if (!tip) return <Navigate to="/tips" replace />;

  const drill = async () => {
    setBusy(true);
    try {
      const s = await api<PracticeSession>("/v1/sessions", { method: "POST", json: { mode: "structures", planned_minutes: 15, plan: { skill: tip.drill } } });
      nav(`/sesion/${s.id}`);
    } catch {
      setBusy(false);
    }
  };

  const examples = mine ? [...tip.examples.filter((e) => e.ok), { ok: false, text: mine.said, mine: true }] : tip.examples;

  return (
    <main className="screen">
      <div className="kicker">
        <span className="mono muted">Gramática rápida · 1 min</span>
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
        <span className="mono muted">Ejemplos</span>
        {examples.map((e, i) => (
          <span key={i} className="example">
            <span className={`mark ${e.ok ? "ok" : "no"}`}>
              <Icon name={e.ok ? "check" : "plus"} size={12} stroke={3} />
            </span>
            <span>
              {e.ok ? rich(e.text) : <s>{e.text.replace(/\*\*/g, "")}</s>}
              {"mine" in e && mine && (
                <span className="mono muted" style={{ display: "block", fontSize: 10.5, marginTop: 3 }}>
                  Lo dijiste {when(mine.date) === "hoy" || when(mine.date) === "ayer" ? when(mine.date) : `el ${when(mine.date)}`}
                </span>
              )}
            </span>
          </span>
        ))}
      </div>
      <div className="card coral" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono">La trampa</span>
          <p style={{ fontSize: 15 }}>{rich(tip.trap)}</p>
        </span>
        <Mascot color={C.aqua} size={64} mood="oh" />
      </div>
      <Cta disabled={busy} icon="mic" onClick={() => void drill()}>
        Practicar · 15 min
      </Cta>
      <BottomNav />
    </main>
  );
}
