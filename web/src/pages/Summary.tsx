import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError, api, type Evaluation, type PracticeSession } from "../api/client";
import { Cta, Icon, Mascot, Round, Tag, C } from "../components/ui";

function mins(ms: number) {
  return (ms / 60000).toFixed(1).replace(/\.0$/, "");
}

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
  const total = s.user_speech_ms + s.tutor_speech_ms;
  const share = total ? Math.round((s.user_speech_ms / total) * 100) : null;
  const header = (title: string) => (
    <div className="top-title">
      <Round icon="back" to="/" label="Inicio" />
      <h1 className="h-lg">{title}</h1>
    </div>
  );

  const retry = async () => {
    try {
      setEv(await api<Evaluation>(`/v1/sessions/${id}/evaluate`, { method: "POST" }));
    } catch {
      /* stays failed */
    }
  };

  if (!ev || ev.status === "queued") {
    const step = Math.min(STEPS.length - 1, Math.floor(tick / 3));
    return (
      <main className="screen">
        <span className="mono muted">{Math.max(1, Math.round(s.active_ms / 60000))} min · {String(s.plan.title ?? "Sesión")}</span>
        <h1 className="h-xl" style={{ fontSize: 56 }}>¡Buena plática!</h1>
        <div className="card coral" style={{ flexDirection: "row", alignItems: "center", borderRadius: 30, padding: 20 }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="mono">Mientras esperas</span>
            <span className="h-md">
              {share !== null ? `Hablaste ${share}% del tiempo` : `Practicaste ${mins(s.active_ms)} min`}
            </span>
          </span>
          <Mascot color={C.aqua} size={84} rotate={-8} mood="smile" />
        </div>
        <div className="card surface" style={{ flex: "1 1 auto", gap: 14 }}>
          <span className="mono muted">Analizando tu sesión · ~1 a 3 min</span>
          {STEPS.map((t, i) => (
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
            <span style={{ display: "block", height: "100%", width: `${((step + 1) / STEPS.length) * 100}%`, background: C.mustard, transition: "width 600ms" }} />
          </span>
        </div>
        <Cta to="/" tone="dark" icon={null}>Te aviso en el inicio</Cta>
      </main>
    );
  }

  if (ev.status === "failed")
    return (
      <main className="screen">
        {header("Ups")}
        <div className="card coral" style={{ borderRadius: 30, padding: 22 }}>
          <span className="mono">No se pudo analizar</span>
          <span className="h-md">Tu audio sigue guardado</span>
          <p>Puede ser que el servicio de audio o el evaluador no respondieron. Inténtalo otra vez.</p>
        </div>
        <span className="spacer" />
        <Cta tone="coral" onClick={() => void retry()}>Analizar otra vez</Cta>
      </main>
    );

  const c = ev.content;
  const d = ev.delivery;
  const fixes = ev.corrections;
  const diagnostic = s.mode === "diagnostic";
  return (
    <main className="screen">
      {header("¡Listo!")}
      <div className="card mustard" style={{ flexDirection: "row", alignItems: "center", borderRadius: 30, padding: 20 }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="mono">{String(s.plan.title ?? "Sesión")} · {Math.max(1, Math.round(s.active_ms / 60000))} min</span>
          <span className="h-md">
            {diagnostic && c ? `Tu nivel hoy: ${c.level_estimate}` : share !== null ? `Hablaste ${share}% del tiempo` : "Sesión analizada"}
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
        <>
          <p style={{ fontSize: 15, lineHeight: 1.5, padding: "0 2px" }}>{c.summary_es}</p>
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
        </>
      )}

      {d && (
        <div className="card surface">
          <span className="mono muted">Esta sesión</span>
          <div className="stat-row"><span>Palabras por minuto</span><b>{Math.round(d.wpm)}</b></div>
          <div className="stat-row">
            <span>Muletillas por minuto{d.filler_total ? ` (${Object.entries(d.fillers).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => `"${k}"`).join(", ")})` : ""}</span>
            <b style={{ color: C.mustard }}>{d.filler_per_min}</b>
          </div>
          <div className="stat-row"><span>Pausas largas</span><b style={{ color: C.aqua }}>{d.long_pauses.length}</b></div>
          {ev.caf?.accuracy !== undefined && (
            <div className="stat-row"><span>Frases sin error</span><b style={{ color: C.coral }}>{Math.round(ev.caf.accuracy * 100)}%</b></div>
          )}
        </div>
      )}

      {c && c.next_steps_es.length > 1 && (
        <div className="card periwinkle">
          <span className="mono">{diagnostic ? "Tus primeras metas" : "Qué practicar"}</span>
          {c.next_steps_es.map((n, i) => (
            <span key={i} className="row" style={{ alignItems: "flex-start", gap: 10, justifyContent: "flex-start" }}>
              <span className="mono" style={{ opacity: 0.7, paddingTop: 2 }}>0{i + 1}</span>
              <span style={{ fontSize: 15, flex: 1, textAlign: "left" }}>{n}</span>
            </span>
          ))}
        </div>
      )}

      {fixes.length > 0 && (
        <Link to="/repaso" className="card white" style={{ gap: 10 }}>
          <span className="row between">
            <span className="mono">Tus {fixes.length} arreglos</span>
            <Round icon="arrow" tone="dark" size={36} />
          </span>
          {fixes.map((f) => (
            <span key={f.id} style={{ display: "flex", flexDirection: "column", gap: 2, borderTop: "1px solid #e4e4e4", paddingTop: 8 }}>
              <span style={{ textDecoration: "line-through", opacity: 0.55, fontSize: 14 }}>{f.said}</span>
              <span className="h-sm" style={{ fontSize: 20 }}>{f.better}</span>
              {f.skill_name && <span><Tag dot={C.coral} light>{f.skill_name}</Tag></span>}
            </span>
          ))}
        </Link>
      )}

      {ev.turns.length > 0 && (
        <details className="card surface">
          <summary className="mono muted" style={{ cursor: "pointer" }}>Transcripción</summary>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 8 }}>
            {ev.turns.map((t, i) => (
              <p key={i} style={{ fontSize: 14, color: t.speaker === "learner" ? C.white : C.aqua }}>
                <span className="mono muted" style={{ fontSize: 10 }}>{t.speaker === "learner" ? "Tú" : "Compañero"} · </span>
                {t.text}
              </p>
            ))}
          </div>
        </details>
      )}

      <Cta to={fixes.length ? "/repaso" : "/"}>{fixes.length ? "Repasar mis arreglos" : "Volver al inicio"}</Cta>
    </main>
  );
}
