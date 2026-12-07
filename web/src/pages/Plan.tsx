import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Range, type StudyPlan } from "../api/client";
import { Bar } from "../components/plan";
import { BottomNav, Mascot, Round, Tag, TopTitle, C } from "../components/ui";

const STATUS_TEXT = { done: "Hecha", next: "Sigue", pending: "" } as const;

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
        {r.start === null ? "Se mide en tus próximas sesiones" : `${num(r.start, digits)} → ${num(r.now, digits)}`}
        {r.target !== null && <span style={{ display: "block", color: C.mustard }}>meta {num(r.target, digits)}</span>}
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

  if (error) return <main className="screen"><TopTitle title="Tu plan" /><p className="error">No pude cargar tu plan.</p><span className="spacer" /><BottomNav /></main>;
  if (!plan) return <main className="screen" />;

  if (!plan.ready || !plan.cycle || !plan.week) {
    return (
      <main className="screen">
        <TopTitle title="Tu plan" />
        <div className="card periwinkle hero">
          <span className="hero-text">
            <span className="mono">Primero, el diagnóstico</span>
            <span className="h-md">5 minutos y armo tu plan</span>
            <span style={{ fontSize: 14 }}>Con esa plática sé tu nivel, tu meta del mes y qué practicar cada semana.</span>
          </span>
          <Mascot color={C.mustard} size={84} mood="smile" />
        </div>
        <Link to="/" className="cta dark">Ir a Inicio</Link>
        <span className="spacer" />
        <BottomNav />
      </main>
    );
  }

  const { cycle, week, difficulty } = plan;
  const g = cycle.goal;
  return (
    <main className="screen">
      <TopTitle title="Tu plan" right={difficulty ? <Tag dot={difficulty.value === 3 ? C.coral : difficulty.value === 1 ? C.aqua : C.mustard}>{difficulty.label}</Tag> : undefined} />

      <div className="card coral big" style={{ gap: 10 }}>
        <span className="mono">Ciclo {cycle.number} · semana {cycle.week} de {cycle.weeks}</span>
        <span className="h-xl" style={{ fontSize: 44 }}>{cycle.start_level} → {cycle.target_level}</span>
        <span style={{ fontSize: 14, lineHeight: 1.35 }}>{g.met ? "¡Meta cumplida! Al cerrar el ciclo subes de nivel." : "Tu meta de este ciclo. Se cumple cuando todo lo de abajo llega a su meta."}</span>
        <span className="row between"><span className="mono">Avance</span><span className="mono">{Math.round(g.progress * 100)}%</span></span>
        <Bar value={g.progress} color={C.bg} track="rgba(28,28,28,0.2)" height={10} />
      </div>

      <div className="card surface" style={{ paddingTop: 12, paddingBottom: 4 }}>
        <span className="mono muted">Esta semana · foco {week.focus_name}</span>
        {week.slots.map((s, i) => (
          <div key={i} className="list-row">
            <span className="row" style={{ gap: 10 }}>
              <span style={{ width: 12, height: 12, borderRadius: 6, flex: "none", background: s.status === "done" ? C.aqua : s.status === "next" ? C.coral : "transparent", border: s.status === "pending" ? `2px solid #555` : 0 }} />
              <span style={{ fontWeight: s.status === "next" ? 700 : 400, color: s.status === "pending" ? C.muted : undefined }}>{s.label}</span>
            </span>
            <span className="mono" style={{ color: s.status === "next" ? C.coral : C.muted }}>{STATUS_TEXT[s.status]}</span>
          </div>
        ))}
      </div>

      <Link to="/" className="card mustard" style={{ flexDirection: "row", alignItems: "center" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span className="mono">Lo que sigue</span>
          <span className="h-sm">{week.slots.find((s) => s.status === "next")?.label ?? "Tu sesión de hoy"}</span>
        </span>
        <Round icon="arrow" tone="dark" />
      </Link>

      <Link to="/practicar/shadowing" className="card surface" style={{ flexDirection: "row", alignItems: "center" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span className="mono" style={{ color: C.aqua }}>Antes de cada sesión · 3 min</span>
          <span style={{ fontSize: 15 }}>Shadowing con frases de tu foco{plan.warmup?.due_words ? ` y ${plan.warmup.due_words} palabras por repasar` : ""}.</span>
        </span>
        <Round icon="arrow" />
      </Link>

      <div className="card surface" style={{ paddingTop: 12, paddingBottom: 4 }}>
        <span className="mono muted">Lo que mide tu meta</span>
        {g.skills.map((s) => (
          <Link key={s.key} to={`/habilidades/${s.key}`} className="list-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}>
            <span className="row between">
              <span>{s.name}</span>
              <span className="mono muted">{s.score === null ? "—" : Math.round(s.score)} / 75</span>
            </span>
            <Bar value={s.part} color={s.part >= 1 ? C.aqua : C.mustard} height={6} />
          </Link>
        ))}
        <Metric label="Muletillas" unit="por minuto, menos es mejor" r={g.fillers} />
        <Metric label="Fluidez" unit="palabras por minuto" r={g.fluency.wpm} digits={0} />
      </div>

      <button className="card dashed" onClick={() => setHow(!how)} style={{ textAlign: "left", color: C.white }}>
        <span className="mono" style={{ color: C.aqua }}>{how ? "Cerrar" : "Cómo se ajusta tu plan"}</span>
        {how && (
          <span style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 14, lineHeight: 1.4, marginTop: 8 }}>
            <span>Cuentan sesiones, no días: si faltas, sigues donde te quedaste.</span>
            <span>Si el foco te sale bien dos veces, la plática se pone más difícil; si te cuesta, te doy más apoyo.</span>
            <span>Si se cuelan muchas muletillas, la siguiente es una historia 4/3/2.</span>
            <span>Tus repasos pendientes salen dentro de la plática, y lo que llevas 10 días sin tocar regresa.</span>
            <span>El chequeo de 5 minutos cierra la semana y elige el foco de la siguiente.</span>
          </span>
        )}
      </button>

      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
