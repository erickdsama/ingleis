import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type PracticeSession, type Progress, type Skill } from "../api/client";
import { BottomNav, Mascot, Tag, TopTitle, C } from "../components/ui";

const MODE_NAMES: Record<string, string> = {
  diagnostic: "Diagnóstico",
  today: "Sesión de hoy",
  news: "Noticias",
  situation: "Situación",
  structures: "Estructuras",
  story: "Historia 4/3/2",
  free: "Plática libre",
};
const COLORS = [C.coral, C.aqua, C.mustard, C.periwinkle];
const DONE = new Set(["finished", "evaluating", "evaluated", "failed"]);
const STATUS: Record<string, string> = { paused: "En pausa · ", evaluating: "Analizando · ", failed: "Sin analizar · " };

/** Words per minute across evaluated sessions, as a small line. */
function Trend({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = Math.max(...values) * 1.15;
  const min = Math.min(...values) * 0.85;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 300},${90 - ((v - min) / (max - min || 1)) * 80}`).join(" ");
  return (
    <svg viewBox="0 0 300 100" style={{ width: "100%", height: 90 }} aria-hidden="true">
      <polyline points={`0,100 ${pts} 300,100`} fill={C.coral} stroke="none" />
      <polyline points={pts} fill="none" stroke={C.bg} strokeWidth="3" />
    </svg>
  );
}

export default function History() {
  const [items, setItems] = useState<PracticeSession[] | null>(null);
  const [error, setError] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [skills, setSkills] = useState<Skill[]>([]);

  useEffect(() => {
    api<PracticeSession[]>("/v1/sessions").then(setItems).catch(() => setError(true));
    api<Progress>("/v1/progress").then(setProgress).catch(() => undefined);
    api<Skill[]>("/v1/skills").then(setSkills).catch(() => undefined);
  }, []);
  const wpm = (progress?.points ?? []).map((p) => p.wpm).filter((v): v is number => v !== null);
  const working = skills.filter((k) => k.score !== null).sort((a, b) => (a.score ?? 0) - (b.score ?? 0)).slice(0, 4);

  const done = (items ?? []).filter((s) => DONE.has(s.status));
  const minutes = Math.round(done.reduce((a, s) => a + s.active_ms, 0) / 60000);
  const speaking = Math.round(done.reduce((a, s) => a + s.user_speech_ms, 0) / 60000);

  return (
    <main className="screen">
      <TopTitle title="Progreso" right={progress?.level ? <Tag dot={C.aqua}>Nivel {progress.level}</Tag> : undefined} />
      {error && <p className="error">No pude cargar tu historial.</p>}
      <div className="grid2">
        <div className="card mustard tile">
          <span className="big-num">{minutes}</span>
          <span>minutos practicados</span>
        </div>
        <div className="card aqua tile">
          <span className="big-num">{speaking}</span>
          <span>minutos hablando tú</span>
        </div>
      </div>
      {wpm.length >= 2 && (
        <div className="card periwinkle" style={{ paddingBottom: 0 }}>
          <span className="row between">
            <span className="h-md">Fluidez</span>
            <Tag dot={C.white}>{Math.round(wpm[wpm.length - 1])} palabras/min</Tag>
          </span>
          <Trend values={wpm} />
        </div>
      )}
      {working.length > 0 && (
        <div className="card surface">
          <span className="mono muted">Sigues trabajando en</span>
          {working.map((k) => (
            <span key={k.key} style={{ display: "flex", flexDirection: "column", gap: 6, padding: "4px 0" }}>
              <span className="row between">
                <span className="h-sm" style={{ fontSize: 20 }}>{k.name}</span>
                <span className="mono muted">{Math.round(k.score ?? 0)}</span>
              </span>
              <span style={{ height: 6, borderRadius: 3, background: "#3a3a3a", overflow: "hidden" }}>
                <span style={{ display: "block", height: "100%", width: `${k.score}%`, background: (k.score ?? 0) < 50 ? C.coral : (k.score ?? 0) < 75 ? C.mustard : C.aqua }} />
              </span>
            </span>
          ))}
        </div>
      )}
      {items && items.length === 0 && (
        <div className="card periwinkle" style={{ flexDirection: "row", alignItems: "flex-end" }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="mono">Todavía nada</span>
            <span className="h-sm">Tu primera plática aparece aquí</span>
          </span>
          <Mascot color={C.aqua} size={70} mood="smile" />
        </div>
      )}
      {items && items.length > 0 && (
        <div className="card surface" style={{ paddingTop: 10, paddingBottom: 6 }}>
          <span className="mono muted" style={{ paddingTop: 6 }}>Tus sesiones</span>
          {items.map((s, i) => {
            const total = s.user_speech_ms + s.tutor_speech_ms;
            return (
              <Link key={s.id} to={DONE.has(s.status) ? `/sesion/${s.id}/resumen` : `/sesion/${s.id}`} className="list-row">
                <span className="row" style={{ gap: 10 }}>
                  <span style={{ width: 10, height: 10, borderRadius: 5, background: COLORS[i % COLORS.length], flex: "none" }} />
                  <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ fontWeight: 600 }}>{String(s.plan.title ?? MODE_NAMES[s.mode] ?? s.mode)}</span>
                    <span className="mono muted" style={{ fontSize: 11 }}>
                      {MODE_NAMES[s.mode] ?? s.mode} · {new Date(s.started_at ?? s.created_at).toLocaleDateString()}
                    </span>
                  </span>
                </span>
                <span className="mono" style={{ fontSize: 11, textAlign: "right", flex: "none" }}>
                  {STATUS[s.status] ?? ""}
                  {Math.round(s.active_ms / 60000)} min{total ? ` · tú ${Math.round((s.user_speech_ms / total) * 100)}%` : ""}
                </span>
              </Link>
            );
          })}
        </div>
      )}
      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
