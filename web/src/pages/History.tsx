import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type PracticeSession, type Progress, type Skill, type StudyPlan } from "../api/client";
import { BottomNav, Mascot, Tag, TopTitle, C } from "../components/ui";

const MODE_NAMES: Record<string, string> = {
  diagnostic: "Diagnóstico",
  today: "Sesión de hoy",
  news: "Noticias",
  situation: "Situación",
  structures: "Estructuras",
  story: "Historia 4/3/2",
  free: "Plática libre",
  check: "Chequeo de la semana",
  meeting: "Junta real",
};
const COLORS = [C.coral, C.aqua, C.mustard, C.periwinkle];
const DONE = new Set(["finished", "evaluating", "evaluated", "failed"]);
const STATUS: Record<string, string> = { paused: "En pausa", evaluating: "Analizando", failed: "Sin analizar", transcribing: "Transcribiendo", choose_speaker: "Elige tu voz" };

export default function History() {
  const [items, setItems] = useState<PracticeSession[] | null>(null);
  const [error, setError] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [plan, setPlan] = useState<StudyPlan | null>(null);

  useEffect(() => {
    api<PracticeSession[]>("/v1/sessions").then(setItems).catch(() => setError(true));
    api<Progress>("/v1/progress").then(setProgress).catch(() => undefined);
    api<Skill[]>("/v1/skills").then(setSkills).catch(() => undefined);
    api<StudyPlan>("/v1/plan").then(setPlan).catch(() => undefined);
  }, []);
  const working = skills.filter((k) => k.score !== null).sort((a, b) => (a.score ?? 0) - (b.score ?? 0)).slice(0, 2);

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
      <WeekTrend plan={plan} />
      {working.length > 0 && (
        <div className="card surface">
          <span className="row between">
            <span className="mono muted">Lo que más te cuesta</span>
            <Link to="/habilidades" className="mono" style={{ color: C.aqua }}>Ver tu mapa</Link>
          </span>
          {working.map((k) => (
            <Link key={k.key} to={`/habilidades/${k.key}`} style={{ display: "flex", flexDirection: "column", gap: 6, padding: "4px 0" }}>
              <span className="row between">
                <span className="h-sm" style={{ fontSize: 20 }}>{k.name}</span>
                <span className="mono muted">{Math.round(k.score ?? 0)}</span>
              </span>
              <span style={{ height: 6, borderRadius: 3, background: "#3a3a3a", overflow: "hidden" }}>
                <span style={{ display: "block", height: "100%", width: `${k.score}%`, background: (k.score ?? 0) < 50 ? C.coral : (k.score ?? 0) < 75 ? C.mustard : C.aqua }} />
              </span>
            </Link>
          ))}
        </div>
      )}
      <div className="grid2">
        <Link to="/habilidades" className="card surface tile" style={{ minHeight: 96 }}>
          <span className="mono" style={{ color: C.aqua }}>Tu mapa</span>
          <span className="h-sm" style={{ fontSize: 20 }}>Tus habilidades</span>
        </Link>
        <Link to="/tips" className="card surface tile" style={{ minHeight: 96 }}>
          <span className="mono" style={{ color: C.mustard }}>1 min</span>
          <span className="h-sm" style={{ fontSize: 20 }}>Gramática rápida</span>
        </Link>
      </div>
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
            return (
              <Link key={s.id} to={s.mode === "meeting" ? `/junta/${s.id}` : DONE.has(s.status) ? `/sesion/${s.id}/resumen` : `/sesion/${s.id}`} className="list-row">
                <span className="row" style={{ gap: 10 }}>
                  <span style={{ width: 10, height: 10, borderRadius: 5, background: COLORS[i % COLORS.length], flex: "none" }} />
                  <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ fontWeight: 600 }}>{String(s.plan.title ?? MODE_NAMES[s.mode] ?? s.mode)}</span>
                    <span className="mono muted" style={{ fontSize: 11 }}>
                      {new Date(s.started_at ?? s.created_at).toLocaleDateString()}
                    </span>
                  </span>
                </span>
                <span className="mono" style={{ fontSize: 11, textAlign: "right", flex: "none" }}>
                  {STATUS[s.status] ?? `${Math.max(1, Math.round(s.active_ms / 60000))} min`}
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

/** Week by week: filler words and speed, the two numbers the cycle goal tracks besides skills. */
function WeekTrend({ plan }: { plan: StudyPlan | null }) {
  if (!plan?.ready) return null;
  const weeks = (plan.history ?? []).filter((w) => w.filler_per_min !== undefined || w.wpm !== undefined).slice(-4);
  const maxF = Math.max(4, ...weeks.map((w) => w.filler_per_min ?? 0));
  return (
    <Link to="/plan" className="card surface" style={{ gap: 10 }}>
      <span className="row between">
        <span className="mono muted">Semana a semana</span>
        <span className="mono" style={{ color: C.aqua }}>Tu plan →</span>
      </span>
      {weeks.length === 0 ? (
        <span style={{ fontSize: 14, color: C.muted }}>Tus muletillas y tu fluidez por semana aparecen después de tus primeras sesiones analizadas.</span>
      ) : (
        weeks.map((w) => (
          <span key={`${w.index}-${w.focus}`} style={{ display: "grid", gridTemplateColumns: "54px 1fr 72px", gap: 10, alignItems: "center" }}>
            <span className="mono muted">Sem {w.index}</span>
            <span style={{ height: 8, borderRadius: 4, background: "#3a3a3a", overflow: "hidden" }}>
              <span style={{ display: "block", height: "100%", width: `${((w.filler_per_min ?? 0) / maxF) * 100}%`, background: C.coral }} />
            </span>
            <span className="mono" style={{ textAlign: "right", textTransform: "none" }}>{w.wpm !== undefined ? `${Math.round(w.wpm)} p/min` : "—"}</span>
          </span>
        ))
      )}
      {weeks.length > 0 && <span className="mono muted" style={{ fontSize: 11, textTransform: "none" }}>Barra: muletillas por minuto (menos es mejor) · derecha: palabras por minuto</span>}
    </Link>
  );
}
