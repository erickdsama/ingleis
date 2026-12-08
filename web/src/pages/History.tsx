import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type PracticeSession, type Progress, type Skill, type StudyPlan } from "../api/client";
import { BottomNav, Mascot, Tag, TopTitle, C } from "../components/ui";
import { locale, t } from "../lib/i18n";

const modeName = (mode: string): string | undefined =>
  ({
    diagnostic: t("Diagnóstico", "Diagnostic"),
    today: t("Sesión de hoy", "Today's session"),
    news: t("Noticias", "News"),
    situation: t("Situación", "Situation"),
    structures: t("Estructuras", "Structures"),
    story: t("Historia 4/3/2", "4/3/2 story"),
    free: t("Plática libre", "Free talk"),
    check: t("Chequeo de la semana", "Weekly check"),
    meeting: t("Junta real", "Real meeting"),
  })[mode];
const COLORS = [C.coral, C.aqua, C.mustard, C.periwinkle];
const DONE = new Set(["finished", "evaluating", "evaluated", "failed"]);
const statusName = (s: string): string | undefined =>
  ({ paused: t("En pausa", "Paused"), evaluating: t("Analizando", "Analyzing"), failed: t("Sin analizar", "Not analyzed"),
    transcribing: t("Transcribiendo", "Transcribing"),
    choose_speaker: t("Elige tu voz", "Pick your voice"),
  })[s];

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
      <TopTitle title={t("Progreso", "Progress")} right={progress?.level ? <Tag dot={C.aqua}>{t("Nivel", "Level")} {progress.level}</Tag> : undefined} />
      {error && <p className="error">{t("No pude cargar tu historial.", "I couldn't load your history.")}</p>}
      <div className="grid2">
        <div className="card mustard tile">
          <span className="big-num">{minutes}</span>
          <span>{t("minutos practicados", "minutes practiced")}</span>
        </div>
        <div className="card aqua tile">
          <span className="big-num">{speaking}</span>
          <span>{t("minutos hablando tú", "minutes of you talking")}</span>
        </div>
      </div>
      <WeekTrend plan={plan} />
      {working.length > 0 && (
        <div className="card surface">
          <span className="row between">
            <span className="mono muted">{t("Lo que más te cuesta", "What's hardest for you")}</span>
            <Link to="/habilidades" className="mono" style={{ color: C.aqua }}>{t("Ver tu mapa", "See your map")}</Link>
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
          <span className="mono" style={{ color: C.aqua }}>{t("Tu mapa", "Your map")}</span>
          <span className="h-sm" style={{ fontSize: 20 }}>{t("Tus habilidades", "Your skills")}</span>
        </Link>
        <Link to="/tips" className="card surface tile" style={{ minHeight: 96 }}>
          <span className="mono" style={{ color: C.mustard }}>1 min</span>
          <span className="h-sm" style={{ fontSize: 20 }}>{t("Gramática rápida", "Quick grammar")}</span>
        </Link>
      </div>
      {items && items.length === 0 && (
        <div className="card periwinkle" style={{ flexDirection: "row", alignItems: "flex-end" }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="mono">{t("Todavía nada", "Nothing yet")}</span>
            <span className="h-sm">{t("Tu primera plática aparece aquí", "Your first talk shows up here")}</span>
          </span>
          <Mascot color={C.aqua} size={70} mood="smile" />
        </div>
      )}
      {items && items.length > 0 && (
        <div className="card surface" style={{ paddingTop: 10, paddingBottom: 6 }}>
          <span className="mono muted" style={{ paddingTop: 6 }}>{t("Tus sesiones", "Your sessions")}</span>
          {items.map((s, i) => {
            return (
              <Link key={s.id} to={s.mode === "meeting" ? `/junta/${s.id}` : DONE.has(s.status) ? `/sesion/${s.id}/resumen` : `/sesion/${s.id}`} className="list-row">
                <span className="row" style={{ gap: 10 }}>
                  <span style={{ width: 10, height: 10, borderRadius: 5, background: COLORS[i % COLORS.length], flex: "none" }} />
                  <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ fontWeight: 600 }}>{String(s.plan.title ?? modeName(s.mode) ?? s.mode)}</span>
                    <span className="mono muted" style={{ fontSize: 11 }}>
                      {new Date(s.started_at ?? s.created_at).toLocaleDateString(locale())}
                    </span>
                  </span>
                </span>
                <span className="mono" style={{ fontSize: 11, textAlign: "right", flex: "none" }}>
                  {statusName(s.status) ?? `${Math.max(1, Math.round(s.active_ms / 60000))} min`}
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
        <span className="mono muted">{t("Semana a semana", "Week by week")}</span>
        <span className="mono" style={{ color: C.aqua }}>{t("Tu plan →", "Your plan →")}</span>
      </span>
      {weeks.length === 0 ? (
        <span style={{ fontSize: 14, color: C.muted }}>{t("Tus muletillas y tu fluidez por semana aparecen después de tus primeras sesiones analizadas.", "Your filler words and fluency per week show up after your first analyzed sessions.")}</span>
      ) : (
        weeks.map((w) => (
          <span key={`${w.index}-${w.focus}`} style={{ display: "grid", gridTemplateColumns: "54px 1fr 72px", gap: 10, alignItems: "center" }}>
            <span className="mono muted">{t("Sem", "Wk")} {w.index}</span>
            <span style={{ height: 8, borderRadius: 4, background: "#3a3a3a", overflow: "hidden" }}>
              <span style={{ display: "block", height: "100%", width: `${((w.filler_per_min ?? 0) / maxF) * 100}%`, background: C.coral }} />
            </span>
            <span className="mono" style={{ textAlign: "right", textTransform: "none" }}>{w.wpm !== undefined ? `${Math.round(w.wpm)} ${t("p/min", "wpm")}` : "—"}</span>
          </span>
        ))
      )}
      {weeks.length > 0 && <span className="mono muted" style={{ fontSize: 11, textTransform: "none" }}>{t("Barra: muletillas por minuto (menos es mejor) · derecha: palabras por minuto", "Bar: filler words per minute (fewer is better) · right: words per minute")}</span>}
    </Link>
  );
}
