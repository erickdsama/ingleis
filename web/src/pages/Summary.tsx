import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError, api, type Evaluation, type PracticeSession, type Skill } from "../api/client";
import { BottomNav, Cta, Icon, Mascot, Round, TopTitle, C } from "../components/ui";
import { t } from "../lib/i18n";
import "../skills.css";

function mins(ms: number) {
  return (ms / 60000).toFixed(1).replace(/\.0$/, "");
}

const steps = (meeting: boolean) => [
  meeting ? t("Juntando tus frases de la junta", "Collecting your lines from the meeting") : t("Transcribiendo tu audio", "Transcribing your audio"),
  t("Buscando muletillas y pausas", "Looking for filler words and pauses"),
  t("Revisando gramática y estructura", "Checking grammar and structure"),
  t("Eligiendo tus 3 arreglos más útiles", "Picking your 3 most useful fixes"),
  t("Actualizando tu mapa de habilidades", "Updating your skill map"),
];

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
    const timer = window.setInterval(() => {
      setTick((x) => x + 1);
      void load();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [ev?.status, load]);

  if (!s) return <main className="screen" />;
  const meeting = s.mode === "meeting";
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
    const STEPS = steps(meeting);
    const step = Math.min(STEPS.length - 1, Math.floor(tick / 3));
    return (
      <main className="screen">
        <span className="mono muted">{Math.max(1, Math.round(s.active_ms / 60000))} min · {String(s.plan.title ?? t("Sesión", "Session"))}</span>
        <h1 className="h-xl" style={{ fontSize: 56 }}>{meeting ? t("Tu junta", "Your meeting") : t("¡Buena plática!", "Good talk!")}</h1>
        <div className="card coral big" style={{ flexDirection: "row", alignItems: "center" }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="mono">{t("Mientras esperas", "While you wait")}</span>
            <span className="h-md">
              {share !== null
                ? meeting
                  ? t(`Hablaste ${share}% de la junta`, `You talked ${share}% of the meeting`)
                  : t(`Hablaste ${share}% del tiempo`, `You talked ${share}% of the time`)
                : t(`Practicaste ${mins(s.active_ms)} min`, `You practiced ${mins(s.active_ms)} min`)}
            </span>
          </span>
          <Mascot color={C.aqua} size={84} rotate={-8} mood="smile" />
        </div>
        <div className="card surface" style={{ flex: "1 1 auto", gap: 14 }}>
          <span className="mono muted">{meeting ? t("Analizando tus frases · ~1 a 3 min", "Analyzing your lines · ~1 to 3 min") : t("Analizando tu sesión · ~1 a 3 min", "Analyzing your session · ~1 to 3 min")}</span>
          {STEPS.map((label, i) => (
            <span key={label} className="row" style={{ opacity: i > step ? 0.4 : 1, justifyContent: "flex-start" }}>
              <span
                style={{
                  width: 32, height: 32, borderRadius: 16, flex: "none", display: "flex", alignItems: "center", justifyContent: "center",
                  background: i < step ? C.aqua : i === step ? C.mustard : "#3a3a3a", color: C.bg, fontSize: 13,
                }}
              >
                {i < step ? <Icon name="check" size={14} stroke={3} /> : i === step ? "…" : ""}
              </span>
              <span style={{ fontSize: 15 }}>{label}</span>
            </span>
          ))}
          <span className="spacer" />
          <span style={{ height: 8, borderRadius: 4, background: "#3a3a3a", overflow: "hidden" }}>
            <span style={{ display: "block", height: "100%", width: `${((step + 1) / STEPS.length) * 100}%`, background: C.mustard, transition: "width 600ms" }} />
          </span>
        </div>
        <span className="mono muted" style={{ textAlign: "center" }}>{t("Puedes salir, te aviso en el inicio", "You can leave, I'll let you know on Home")}</span>
        <BottomNav />
      </main>
    );
  }

  if (ev.status === "failed" && ev.error === "no_key")
    return (
      <main className="screen">
        {header(t("Falta una llave", "A key is missing"))}
        <div className="card coral big">
          <span className="mono">{t("Tu audio sigue guardado", "Your audio is still saved")}</span>
          <span className="h-md">{t("Para corregirte necesito tu llave de Anthropic", "To correct you I need your Anthropic key")}</span>
          <p>{t("Ponla en Tus llaves y luego toca Analizar otra vez. Cada análisis cuesta unos centavos de tu cuenta.", "Add it in Your keys, then tap Analyze again. Each analysis costs a few cents on your account.")}</p>
        </div>
        <span className="spacer" />
        <Cta tone="white" to="/perfil/llaves">{t("Poner mi llave", "Add my key")}</Cta>
        <Cta tone="coral" icon={null} onClick={() => void retry()}>{t("Analizar otra vez", "Analyze again")}</Cta>
        <BottomNav />
      </main>
    );

  if (ev.status === "failed")
    return (
      <main className="screen">
        {header(t("Ups", "Oops"))}
        <div className="card coral big">
          <span className="mono">{t("No se pudo analizar", "Couldn't analyze it")}</span>
          <span className="h-md">{meeting ? t("Tus frases siguen guardadas", "Your lines are still saved") : t("Tu audio sigue guardado", "Your audio is still saved")}</span>
          <p>{t("Puede ser que el servicio de audio o el evaluador no respondieron. Inténtalo otra vez.", "The audio service or the evaluator may not have answered. Try again.")}</p>
        </div>
        <span className="spacer" />
        <Cta tone="coral" onClick={() => void retry()}>{t("Analizar otra vez", "Analyze again")}</Cta>
        <BottomNav />
      </main>
    );

  const c = ev.content;
  const d = ev.delivery;
  const fixes = ev.corrections;
  const diagnostic = s.mode === "diagnostic";
  return (
    <main className="screen">
      {header(t("¡Listo!", "Done!"))}
      <div className="card mustard big" style={{ flexDirection: "row", alignItems: "center" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="mono">{String(s.plan.title ?? t("Sesión", "Session"))} · {Math.max(1, Math.round(s.active_ms / 60000))} min</span>
          <span className="h-md">
            {diagnostic && c
              ? t(`Tu nivel hoy: ${c.level_estimate}`, `Your level today: ${c.level_estimate}`)
              : share !== null
                ? meeting
                  ? t(`Hablaste ${share}% de la junta`, `You talked ${share}% of the meeting`)
                  : t(`Hablaste ${share}% del tiempo`, `You talked ${share}% of the time`)
                : t("Sesión analizada", "Session analyzed")}
          </span>
        </span>
        <Mascot color={C.aqua} size={84} rotate={-8} mood="smile" />
      </div>

      {ev.insufficient && (
        <div className="card coral">
          <span className="mono">{t("Muy poquito audio", "Very little audio")}</span>
          <p>
            {t(
              `Hablaste ${mins(d?.speaking_ms ?? 0)} min. Para corregirte necesito al menos un minuto de tu voz. Esta vez solo te muestro tu ritmo.`,
              `You talked ${mins(d?.speaking_ms ?? 0)} min. To correct you I need at least a minute of your voice. This time I only show your pace.`,
            )}
          </p>
        </div>
      )}

      {c && (
        <div className="grid2">
          <div className="card aqua tile">
            <span className="mono">{t("Lo mejor", "The best part")}</span>
            <span className="h-sm">{c.strength.note_es}</span>
          </div>
          <div className="card coral tile">
            <span className="mono">{t("Para la próxima", "For next time")}</span>
            <span className="h-sm">{c.next_steps_es[0] ?? t("Sigue practicando", "Keep practicing")}</span>
          </div>
        </div>
      )}

      {c && <SkillsUp scores={c.skills ?? []} />}

      {fixes.length > 0 && (
        <Link to="/repaso" className="card white" style={{ gap: 10 }}>
          <span className="row between">
            <span className="mono">{t(`Tus ${fixes.length} arreglos`, `Your ${fixes.length} fixes`)}</span>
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
        <summary className="mono muted" style={{ cursor: "pointer" }}>{meeting ? t("Ver detalles de la junta", "See meeting details") : t("Ver detalles de la sesión", "See session details")}</summary>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, paddingTop: 10 }}>
          {c && <p style={{ fontSize: 15, lineHeight: 1.5 }}>{c.summary_es}</p>}
          {d && (
            <>
              <div className="stat-row"><span>{t("Palabras por minuto", "Words per minute")}</span><b>{Math.round(d.wpm)}</b></div>
              <div className="stat-row"><span>{t("Muletillas por minuto", "Filler words per minute")}</span><b style={{ color: C.mustard }}>{d.filler_per_min}</b></div>
              <div className="stat-row"><span>{t("Pausas largas", "Long pauses")}</span><b style={{ color: C.aqua }}>{d.long_pauses.length}</b></div>
              {ev.caf?.accuracy !== undefined && (
                <div className="stat-row"><span>{t("Frases sin error", "Error-free sentences")}</span><b style={{ color: C.coral }}>{Math.round(ev.caf.accuracy * 100)}%</b></div>
              )}
            </>
          )}
          {c && c.next_steps_es.length > 1 && (
            <>
              <span className="mono muted">{diagnostic ? t("Tus primeras metas", "Your first goals") : t("Qué practicar", "What to practice")}</span>
              {c.next_steps_es.map((n, i) => (
                <p key={i} style={{ fontSize: 15 }}>{i + 1}. {n}</p>
              ))}
            </>
          )}
          {fixes.length > 0 && (
            <>
              <span className="mono muted">{t("Lo que dijiste", "What you said")}</span>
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
              <span className="mono muted">{t("Transcripción", "Transcript")}</span>
              {ev.turns.map((turn, i) => (
                <p key={i} style={{ fontSize: 14, color: turn.speaker === "learner" ? C.white : C.aqua }}>
                  <span className="mono muted" style={{ fontSize: 10 }}>{turn.speaker === "learner" ? t("Tú", "You") : meeting ? t("Antes de ti", "Before you") : t("Compañero", "Partner")} · </span>
                  {turn.text}
                </p>
              ))}
            </>
          )}
        </div>
      </details>

      {fixes.length > 0 && <Cta to="/repaso">{t("Repasar mis arreglos", "Review my fixes")}</Cta>}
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
        <span className="mono">{t("Te salió bien hoy", "You did well today")}</span>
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
