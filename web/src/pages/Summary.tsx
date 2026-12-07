import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError, api, type Evaluation, type PracticeSession, type Skill } from "../api/client";
import { BottomNav, Cta, Icon, Mascot, Round, TopTitle, C } from "../components/ui";
import "../skills.css";

function mins(ms: number) {
  return (ms / 60000).toFixed(1).replace(/\.0$/, "");
}

const MEETING_STEPS = ["Juntando tus frases de la junta", "Buscando muletillas y pausas", "Revisando gramática y estructura", "Eligiendo tus 3 arreglos más útiles", "Actualizando tu mapa de habilidades"];
const STEPS = ["Transcribiendo tu audio", "Buscando muletillas y pausas", "Revisando gramática y estructura", "Eligiendo tus 3 arreglos más útiles", "Actualizando tu mapa de habilidades"];

/** After a session: "analyzing" while the worker runs, then the result. Sessions finished before
 * the evaluator existed are sent to it on first visit. */
export default function Summary() {
  const { id } = useParams();
  const [s, setS] = useState<PracticeSession | null>(null);
  const [ev, setEv] = useState<Evaluation | null>(null);
  const [missing, setMissing] = useState(false);
  const [tick, setTick] = useState(0);
  const asked = useRef(false);

  const load = useCallback(async () => {
    try {
      const e = await api<Evaluation>(`/v1/sessions/${id}/evaluation`);
      setEv(e);
      return e;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setMissing(true);
      return null;
    }
  }, [id]);

  useEffect(() => {
    api<PracticeSession>(`/v1/sessions/${id}`).then(setS).catch(() => undefined);
    void load();
  }, [id, load]);

  // An older session with no evaluation yet: start one.
  useEffect(() => {
    if (!missing || !s || asked.current || s.status !== "finished") return;
    asked.current = true;
    api<Evaluation>(`/v1/sessions/${id}/evaluate`, { method: "POST" }).then((e) => {
      setMissing(false);
      setEv(e);
    }).catch(() => undefined);
  }, [missing, s, id]);

  // Poll while the worker runs; the step list advances on its own so the wait reads as progress.
  useEffect(() => {
    if (ev?.status !== "queued") return;
    const t = window.setInterval(() => {
      setTick((x) => x + 1);
      void load();
    }, 4000);
    return () => window.clearInterval(t);
  }, [ev?.status, load]);

  if (!s) return <main className="screen" />;
  const meeting = s.mode === "meeting";
  const steps = meeting ? MEETING_STEPS : STEPS;
  const total = s.user_speech_ms + s.tutor_speech_ms;
  const share = total ? Math.round((s.user_speech_ms / total) * 100) : null;
  const header = (title: string) => (
    <TopTitle title={title} />
  );

  const retry = async () => {
    try {
      setEv(await api<Evaluation>(`/v1/sessions/${id}/evaluate`, { method: "POST" }));
    } catch {
      /* stays failed */
    }
  };

  if (!ev || ev.status === "queued") {
    const step = Math.min(steps.length - 1, Math.floor(tick / 3));
    return (
      <main className="screen">
        <span className="mono muted">{Math.max(1, Math.round(s.active_ms / 60000))} min · {String(s.plan.title ?? "Sesión")}</span>
        <h1 className="h-xl" style={{ fontSize: 56 }}>{meeting ? "Tu junta" : "¡Buena plática!"}</h1>
        <div className="card coral big" style={{ flexDirection: "row", alignItems: "center" }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="mono">Mientras esperas</span>
            <span className="h-md">
              {share !== null ? `Hablaste ${share}% ${meeting ? "de la junta" : "del tiempo"}` : `Practicaste ${mins(s.active_ms)} min`}
            </span>
          </span>
          <Mascot color={C.aqua} size={84} rotate={-8} mood="smile" />
        </div>
        <div className="card surface" style={{ flex: "1 1 auto", gap: 14 }}>
          <span className="mono muted">{meeting ? "Analizando tus frases" : "Analizando tu sesión"} · ~1 a 3 min</span>
          {steps.map((t, i) => (
            <span key={t} className="row" style={{ opacity: i > step ? 0.4 : 1, justifyContent: "flex-start" }}>
              <span
                style={{
                  width: 32, height: 32, borderRadius: 16, flex: "none", display: "flex", alignItems: "center", justifyContent: "center",
                  background: i < step ? C.aqua : i === step ? C.mustard : "#3a3a3a", color: C.bg, fontSize: 13,
                }}
              >
                {i < step ? <Icon name="check" size={14} stroke={3} /> : i === step ? "…" : ""}
              </span>
              <span style={{ fontSize: 15 }}>{t}</span>
            </span>
          ))}
          <span className="spacer" />
          <span style={{ height: 8, borderRadius: 4, background: "#3a3a3a", overflow: "hidden" }}>
            <span style={{ display: "block", height: "100%", width: `${((step + 1) / steps.length) * 100}%`, background: C.mustard, transition: "width 600ms" }} />
          </span>
        </div>
        <span className="mono muted" style={{ textAlign: "center" }}>Puedes salir, te aviso en el inicio</span>
        <BottomNav />
      </main>
    );
  }

  if (ev.status === "failed" && ev.error === "no_key")
    return (
      <main className="screen">
        {header("Falta una llave")}
        <div className="card coral big">
          <span className="mono">Tu audio sigue guardado</span>
          <span className="h-md">Para corregirte necesito tu llave de Anthropic</span>
          <p>Ponla en Tus llaves y luego toca Analizar otra vez. Cada análisis cuesta unos centavos de tu cuenta.</p>
        </div>
        <span className="spacer" />
        <Cta tone="white" to="/perfil/llaves">Poner mi llave</Cta>
        <Cta tone="coral" icon={null} onClick={() => void retry()}>Analizar otra vez</Cta>
        <BottomNav />
      </main>
    );

  if (ev.status === "failed")
    return (
      <main className="screen">
        {header("Ups")}
        <div className="card coral big">
          <span className="mono">No se pudo analizar</span>
          <span className="h-md">{meeting ? "Tus frases siguen guardadas" : "Tu audio sigue guardado"}</span>
          <p>Puede ser que el servicio de audio o el evaluador no respondieron. Inténtalo otra vez.</p>
        </div>
        <span className="spacer" />
        <Cta tone="coral" onClick={() => void retry()}>Analizar otra vez</Cta>
        <BottomNav />
      </main>
    );

  const c = ev.content;
  const d = ev.delivery;
  const fixes = ev.corrections;
  const diagnostic = s.mode === "diagnostic";
  return (
    <main className="screen">
      {header("¡Listo!")}
      <div className="card mustard big" style={{ flexDirection: "row", alignItems: "center" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="mono">{String(s.plan.title ?? "Sesión")} · {Math.max(1, Math.round(s.active_ms / 60000))} min</span>
          <span className="h-md">
            {diagnostic && c ? `Tu nivel hoy: ${c.level_estimate}` : share !== null ? `Hablaste ${share}% ${meeting ? "de la junta" : "del tiempo"}` : "Sesión analizada"}
          </span>
        </span>
        <Mascot color={C.aqua} size={84} rotate={-8} mood="smile" />
      </div>

      {ev.insufficient && (
        <div className="card coral">
          <span className="mono">Muy poquito audio</span>
          <p>
            Hablaste {mins(d?.speaking_ms ?? 0)} min. Para corregirte necesito al menos un minuto de tu voz. Esta vez solo
            te muestro tu ritmo.
          </p>
        </div>
      )}

      {c && (
        <div className="grid2">
          <div className="card aqua tile">
            <span className="mono">Lo mejor</span>
            <span className="h-sm">{c.strength.note_es}</span>
          </div>
          <div className="card coral tile">
            <span className="mono">Para la próxima</span>
            <span className="h-sm">{c.next_steps_es[0] ?? "Sigue practicando"}</span>
          </div>
        </div>
      )}

      {c && <SkillsUp scores={c.skills ?? []} />}

      {fixes.length > 0 && (
        <Link to="/repaso" className="card white" style={{ gap: 10 }}>
          <span className="row between">
            <span className="mono">Tus {fixes.length} arreglos</span>
            <Round icon="arrow" tone="dark" size={36} />
          </span>
          {fixes.map((f) => (
            <span key={f.id} className="h-sm" style={{ fontSize: 20, borderTop: "1px solid #e4e4e4", paddingTop: 8 }}>
              {f.better}
            </span>
          ))}
        </Link>
      )}

      {/* Everything else stays one tap away, so the first look is just: how did I do, and what do I fix. */}
      <details className="card surface">
        <summary className="mono muted" style={{ cursor: "pointer" }}>{meeting ? "Ver detalles de la junta" : "Ver detalles de la sesión"}</summary>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, paddingTop: 10 }}>
          {c && <p style={{ fontSize: 15, lineHeight: 1.5 }}>{c.summary_es}</p>}
          {d && (
            <>
              <div className="stat-row"><span>Palabras por minuto</span><b>{Math.round(d.wpm)}</b></div>
              <div className="stat-row"><span>Muletillas por minuto</span><b style={{ color: C.mustard }}>{d.filler_per_min}</b></div>
              <div className="stat-row"><span>Pausas largas</span><b style={{ color: C.aqua }}>{d.long_pauses.length}</b></div>
              {ev.caf?.accuracy !== undefined && (
                <div className="stat-row"><span>Frases sin error</span><b style={{ color: C.coral }}>{Math.round(ev.caf.accuracy * 100)}%</b></div>
              )}
            </>
          )}
          {c && c.next_steps_es.length > 1 && (
            <>
              <span className="mono muted">{diagnostic ? "Tus primeras metas" : "Qué practicar"}</span>
              {c.next_steps_es.map((n, i) => (
                <p key={i} style={{ fontSize: 15 }}>{i + 1}. {n}</p>
              ))}
            </>
          )}
          {fixes.length > 0 && (
            <>
              <span className="mono muted">Lo que dijiste</span>
              {fixes.map((f) => (
                <p key={f.id} style={{ fontSize: 14 }}>
                  <span style={{ textDecoration: "line-through", opacity: 0.6 }}>{f.said}</span>
                  {f.skill_name && <span className="muted"> · {f.skill_name}</span>}
                </p>
              ))}
            </>
          )}
          {ev.turns.length > 0 && (
            <>
              <span className="mono muted">Transcripción</span>
              {ev.turns.map((t, i) => (
                <p key={i} style={{ fontSize: 14, color: t.speaker === "learner" ? C.white : C.aqua }}>
                  <span className="mono muted" style={{ fontSize: 10 }}>{t.speaker === "learner" ? "Tú" : meeting ? "Antes de ti" : "Compañero"} · </span>
                  {t.text}
                </p>
              ))}
            </>
          )}
        </div>
      </details>

      {fixes.length > 0 && <Cta to="/repaso">Repasar mis arreglos</Cta>}
      <BottomNav />
    </main>
  );
}

/** Skills that went well in this session (evaluator score 4-5 of 5), each linking to its map entry. */
function SkillsUp({ scores }: { scores: { key: string; score: number }[] }) {
  const [names, setNames] = useState<Record<string, string>>({});
  const good = scores.filter((k) => k.score >= 4).sort((a, b) => b.score - a.score).slice(0, 3);
  useEffect(() => {
    if (!good.length) return;
    api<Skill[]>("/v1/skills")
      .then((all) => setNames(Object.fromEntries(all.map((k) => [k.key, k.name.split(" (")[0]]))))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [good.length]);
  if (!good.length) return null;
  return (
    <div className="card periwinkle" style={{ gap: 10 }}>
      <span className="row between">
        <span className="mono">Te salió bien hoy</span>
        <Icon name="stats" size={18} />
      </span>
      <span style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {good.map((k) => (
          <Link key={k.key} to={`/habilidades/${k.key}`} className="skill-chip" style={{ background: C.white, color: C.bg, display: "inline-flex", alignItems: "center", gap: 6 }}>
            {names[k.key] ?? k.key.replace(/_/g, " ")} <span style={{ color: C.periwinkle }}>↑</span>
          </Link>
        ))}
      </span>
    </div>
  );
}
