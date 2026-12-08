import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Range, type StudyPlan } from "../api/client";
import { Bar } from "../components/plan";
import { BottomNav, Mascot, Round, Tag, TopTitle, C } from "../components/ui";
import { t } from "../lib/i18n";

const statusText = (s: "done" | "next" | "pending") => ({ done: t("Hecha", "Done"), next: t("Sigue", "Next"), pending: "" })[s];

function num(v: number | null | undefined, digits = 1) {
  return v === null || v === undefined ? "—" : Number(v.toFixed(digits)).toString();
}

function Metric({ label, unit, r, digits = 1 }: { label: string; unit: string; r: Range; digits?: number }) {
  return (
    <div className="list-row" style={{ alignItems: "flex-start" }}>
      <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span>{label}</span>
        <span className="mono muted" style={{ fontSize: 11, textTransform: "none" }}>{unit}</span>
      </span>
      <span className="mono" style={{ textAlign: "right", textTransform: "none" }}>
        {r.start === null ? t("Se mide en tus próximas sesiones", "Measured in your next sessions") : `${num(r.start, digits)} → ${num(r.now, digits)}`}
        {r.target !== null && <span style={{ display: "block", color: C.mustard }}>{t("meta", "goal")} {num(r.target, digits)}</span>}
      </span>
    </div>
  );
}

/** The study plan: the cycle goal and what measures it, this week's sessions, how it adjusts. */
export default function Plan() {
  const [plan, setPlan] = useState<StudyPlan | null>(null);
  const [how, setHow] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    api<StudyPlan>("/v1/plan").then(setPlan).catch(() => setError(true));
  }, []);

  if (error) return <main className="screen"><TopTitle title={t("Tu plan", "Your plan")} /><p className="error">{t("No pude cargar tu plan.", "I couldn't load your plan.")}</p><span className="spacer" /><BottomNav /></main>;
  if (!plan) return <main className="screen" />;

  if (!plan.ready || !plan.cycle || !plan.week) {
    return (
      <main className="screen">
        <TopTitle title={t("Tu plan", "Your plan")} />
        <div className="card periwinkle hero">
          <span className="hero-text">
            <span className="mono">{t("Primero, el diagnóstico", "First, the diagnostic")}</span>
            <span className="h-md">{t("5 minutos y armo tu plan", "5 minutes and I build your plan")}</span>
            <span style={{ fontSize: 14 }}>{t("Con esa plática sé tu nivel, tu meta del mes y qué practicar cada semana.", "That talk tells me your level, your goal for the month and what to practice each week.")}</span>
          </span>
          <Mascot color={C.mustard} size={84} mood="smile" />
        </div>
        <Link to="/" className="cta dark">{t("Ir a Inicio", "Go to Home")}</Link>
        <span className="spacer" />
        <BottomNav />
      </main>
    );
  }

  const { cycle, week, difficulty } = plan;
  const g = cycle.goal;
  return (
    <main className="screen">
      <TopTitle title={t("Tu plan", "Your plan")} right={difficulty ? <Tag dot={difficulty.value === 3 ? C.coral : difficulty.value === 1 ? C.aqua : C.mustard}>{difficulty.label}</Tag> : undefined} />

      <div className="card coral big" style={{ gap: 10 }}>
        <span className="mono">{t("Ciclo", "Cycle")} {cycle.number} · {t("semana", "week")} {cycle.week} {t("de", "of")} {cycle.weeks}</span>
        <span className="h-xl" style={{ fontSize: 44 }}>{cycle.start_level} → {cycle.target_level}</span>
        <span style={{ fontSize: 14, lineHeight: 1.35 }}>{g.met ? t("¡Meta cumplida! Al cerrar el ciclo subes de nivel.", "Goal met! You level up when the cycle closes.") : t("Tu meta de este ciclo. Se cumple cuando todo lo de abajo llega a su meta.", "Your goal for this cycle. It's met when everything below reaches its target.")}</span>
        <span className="row between"><span className="mono">{t("Avance", "Progress")}</span><span className="mono">{Math.round(g.progress * 100)}%</span></span>
        <Bar value={g.progress} color={C.bg} track="rgba(28,28,28,0.2)" height={10} />
      </div>

      <div className="card surface" style={{ paddingTop: 12, paddingBottom: 4 }}>
        <span className="mono muted">{t("Esta semana · foco", "This week · focus")} {week.focus_name}</span>
        {week.slots.map((s, i) => (
          <div key={i} className="list-row">
            <span className="row" style={{ gap: 10 }}>
              <span style={{ width: 12, height: 12, borderRadius: 6, flex: "none", background: s.status === "done" ? C.aqua : s.status === "next" ? C.coral : "transparent", border: s.status === "pending" ? `2px solid #555` : 0 }} />
              <span style={{ fontWeight: s.status === "next" ? 700 : 400, color: s.status === "pending" ? C.muted : undefined }}>{s.label}</span>
            </span>
            <span className="mono" style={{ color: s.status === "next" ? C.coral : C.muted }}>{statusText(s.status)}</span>
          </div>
        ))}
      </div>

      <Link to="/" className="card mustard" style={{ flexDirection: "row", alignItems: "center" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span className="mono">{t("Lo que sigue", "Up next")}</span>
          <span className="h-sm">{week.slots.find((s) => s.status === "next")?.label ?? t("Tu sesión de hoy", "Today's session")}</span>
        </span>
        <Round icon="arrow" tone="dark" />
      </Link>

      <Link to="/practicar/shadowing" className="card surface" style={{ flexDirection: "row", alignItems: "center" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span className="mono" style={{ color: C.aqua }}>{t("Antes de cada sesión · 3 min", "Before each session · 3 min")}</span>
          <span style={{ fontSize: 15 }}>{t("Shadowing con frases de tu foco", "Shadowing with phrases on your focus")}{plan.warmup?.due_words ? t(` y ${plan.warmup.due_words} palabras por repasar`, ` and ${plan.warmup.due_words} words to review`) : ""}.</span>
        </span>
        <Round icon="arrow" />
      </Link>

      <div className="card surface" style={{ paddingTop: 12, paddingBottom: 4 }}>
        <span className="mono muted">{t("Lo que mide tu meta", "What measures your goal")}</span>
        {g.skills.map((s) => (
          <Link key={s.key} to={`/habilidades/${s.key}`} className="list-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}>
            <span className="row between">
              <span>{s.name}</span>
              <span className="mono muted">{s.score === null ? "—" : Math.round(s.score)} / 75</span>
            </span>
            <Bar value={s.part} color={s.part >= 1 ? C.aqua : C.mustard} height={6} />
          </Link>
        ))}
        <Metric label={t("Muletillas", "Filler words")} unit={t("por minuto, menos es mejor", "per minute, fewer is better")} r={g.fillers} />
        <Metric label={t("Fluidez", "Fluency")} unit={t("palabras por minuto", "words per minute")} r={g.fluency.wpm} digits={0} />
      </div>

      <button className="card dashed" onClick={() => setHow(!how)} style={{ textAlign: "left", color: C.white }}>
        <span className="mono" style={{ color: C.aqua }}>{how ? t("Cerrar", "Close") : t("Cómo se ajusta tu plan", "How your plan adjusts")}</span>
        {how && (
          <span style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 14, lineHeight: 1.4, marginTop: 8 }}>
            <span>{t("Cuentan sesiones, no días: si faltas, sigues donde te quedaste.", "Sessions count, not days: if you miss one, you pick up where you left off.")}</span>
            <span>{t("Si el foco te sale bien dos veces, la plática se pone más difícil; si te cuesta, te doy más apoyo.", "Get the focus right twice and the talk gets harder; if it's hard, you get more support.")}</span>
            <span>{t("Si se cuelan muchas muletillas, la siguiente es una historia 4/3/2.", "Lots of filler words and the next one is a 4/3/2 story.")}</span>
            <span>{t("Tus repasos pendientes salen dentro de la plática, y lo que llevas 10 días sin tocar regresa.", "Your pending reviews come up inside the talk, and anything untouched for 10 days comes back.")}</span>
            <span>{t("El chequeo de 5 minutos cierra la semana y elige el foco de la siguiente.", "The 5-minute check closes the week and picks next week's focus.")}</span>
          </span>
        )}
      </button>

      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
