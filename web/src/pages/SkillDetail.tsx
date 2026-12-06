import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, type PracticeSession, type SkillDetail as Detail } from "../api/client";
import { BottomNav, C, Cta, Icon, Mascot, Tag } from "../components/ui";
import { tipFor } from "../lib/tips";
import { when } from "../lib/when";
import { LEVEL } from "./Skills";
import "../skills.css";

/** One skill: how your last uses went, your own sentences, the rule and a drill. */
export default function SkillDetail() {
  const { key = "" } = useParams();
  const nav = useNavigate();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setD(null);
    api<Detail>(`/v1/skills/${key}`).then(setD).catch(() => setError(true));
  }, [key]);

  const drill = async () => {
    setBusy(true);
    try {
      const s = await api<PracticeSession>("/v1/sessions", { method: "POST", json: { mode: "structures", planned_minutes: 15, plan: { skill: key } } });
      nav(`/sesion/${s.id}`);
    } catch {
      setBusy(false);
    }
  };

  const tip = tipFor(key);
  const lv = d && d.level !== "unseen" ? LEVEL[d.level] : null;
  const right = d ? d.uses.filter((u) => u.score >= 4).length : 0;

  return (
    <main className="screen">
      <div className="kicker">
        <Link to="/habilidades" className="mono muted">Tu mapa{lv ? ` · ${lv.label}` : ""}</Link>
      </div>
      {error && <p className="error">No encontré esta habilidad.</p>}
      {d && (
        <>
          <div className={`card big ${lv?.card ?? "surface"}`} style={{ borderRadius: 30, padding: 20, gap: 12 }}>
            <span className="row between">
              <Tag light dot={C.coral}>{d.cefr}</Tag>
              <span className="mono">{d.samples === 0 ? "Sin datos aún" : `Vista ${d.samples} ${d.samples === 1 ? "vez" : "veces"}`}</span>
            </span>
            <span className="h-lg" style={{ fontSize: 40 }}>{d.name}</span>
            {d.uses.length > 0 && (
              <>
                <span className="uses" aria-label="Tus últimos usos">
                  {d.uses.map((u) => (
                    <span key={u.session_id} className={u.score >= 4 ? "ok" : ""} style={{ height: `${30 + u.score * 14}%` }} title={u.evidence ?? undefined} />
                  ))}
                </span>
                <span className="mono">
                  {d.uses.length === 1 ? "Último uso" : `Últimos ${d.uses.length} usos`} · {right} bien
                </span>
              </>
            )}
            {tip && (
              <Link to={`/tips/${tip.id}`} className="pill-link">
                Ver la regla · 1 min
              </Link>
            )}
          </div>
          <div className="card surface" style={{ gap: 10 }}>
            <span className="mono muted">Tus frases</span>
            {d.sentences.length === 0 && <p className="muted">Aún no hay frases tuyas con errores aquí. ¡Bien!</p>}
            {d.sentences.slice(0, 6).map((s) => {
              const ok = s.status === "mastered";
              const isOpen = open === s.id;
              return (
                <button key={s.id} className="sentence" onClick={() => setOpen(isOpen ? null : s.id)}>
                  <span className="top">
                    <span className="said" style={ok ? undefined : { textDecoration: isOpen ? "line-through" : undefined, opacity: isOpen ? 0.6 : 1 }}>
                      {ok ? s.better : s.said}
                    </span>
                    <span className={`mark ${ok ? "ok" : "no"}`} aria-label={ok ? "Ya te sale" : "Por repasar"}>
                      <Icon name={ok ? "check" : "plus"} size={14} stroke={3} />
                    </span>
                  </span>
                  {isOpen && !ok && (
                    <span style={{ fontSize: 15, color: C.aqua }}>
                      {s.better}
                      <span style={{ display: "block", fontSize: 13, color: C.muted, marginTop: 4 }}>{s.why}</span>
                    </span>
                  )}
                  <span className="mono muted" style={{ fontSize: 10.5 }}>
                    {when(s.date)}
                    {s.session_title ? ` · ${s.session_title}` : ""}
                  </span>
                </button>
              );
            })}
          </div>
          {d.sentences.length === 0 && d.uses.length === 0 && (
            <span className="row" style={{ justifyContent: "center" }}>
              <Mascot color={C.periwinkle} size={70} mood="calm" />
            </span>
          )}
          <span className="spacer" />
          <Cta tone="coral" icon="mic" disabled={busy} onClick={() => void drill()}>
            Practicarla · 15 min
          </Cta>
        </>
      )}
      {!d && <span className="spacer" />}
      <BottomNav />
    </main>
  );
}
