import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { api, type PracticeSession } from "../api/client";
import { BottomNav, Cta, Icon, Mascot, Round, Tag, C } from "../components/ui";
import { t } from "../lib/i18n";
import { SessionEngine } from "../lib/sessionEngine";

const errorText = (code: string): string | undefined =>
  ({
    mic_denied: t("Sin permiso de micrófono. Actívalo en los ajustes del navegador.", "No microphone permission. Turn it on in the browser settings."),
    connect_failed: t("No se pudo conectar con la voz. Revisa tus llaves en Perfil e intenta otra vez.", "Couldn't connect the voice. Check your keys in Profile and try again."),
    session_open_elsewhere: t("Esta sesión está abierta en otra pestaña o dispositivo.", "This session is open in another tab or device."),
    voice_unavailable: t("El proveedor de voz no respondió. Intenta en un momento.", "The voice provider didn't answer. Try again in a moment."),
    voice_rate_limited: t("El proveedor de voz está saturado. Intenta en un momento.", "The voice provider is busy. Try again in a moment."),
  })[code];

const modeLabel = (mode: string): string =>
  ({
    diagnostic: t("Diagnóstico", "Diagnostic"),
    situation: t("Situación", "Situation"),
    structures: t("Estructuras", "Structures"),
    story: t("Historia 4/3/2", "4/3/2 story"),
    free: t("Plática libre", "Free talk"),
    news: t("Noticias", "News"),
    today: t("Sesión de hoy", "Today's session"),
  })[mode] ?? mode;

const diagnosticTopics = () => [
  { text: t("Cuéntame de tu trabajo", "Tell me about your work"), bg: C.aqua },
  { text: t("Un problema que resolviste", "A problem you solved"), bg: C.mustard },
  { text: t("Tus planes para el próximo año", "Your plans for next year"), bg: C.periwinkle, ink: C.white },
];

const DONE = new Set(["finished", "evaluating", "evaluated", "failed"]);

function fmt(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export default function Room() {
  const { id } = useParams();
  const [session, setSession] = useState<PracticeSession | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    api<PracticeSession>(`/v1/sessions/${id}`).then(setSession).catch(() => setError(true));
  }, [id]);

  if (error)
    return (
      <main className="screen">
        <p className="error">{t("No encontré esta sesión.", "I couldn't find this session.")}</p>
        <BottomNav />
      </main>
    );
  if (!session) return <main className="screen" />;
  return <Live session={session} />;
}

/** What the session is about, in one line, from the plan the server picked. */
function brief(s: PracticeSession): string {
  const p = s.plan as Record<string, unknown>;
  return String(p.scenario ?? p.structure_prompt ?? p.topic ?? p.topics ?? "");
}

function Live({ session }: { session: PracticeSession }) {
  const nav = useNavigate();
  const engine = useMemo(() => new SessionEngine(session, (s) => nav(`/sesion/${s.id}/resumen`, { replace: true })), [session, nav]);
  const s = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const [captions, setCaptions] = useState(false);

  useEffect(() => {
    const onHide = () => engine.pauseOnUnload();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      void engine.dispose();
    };
  }, [engine]);

  if (DONE.has(session.status)) return <Navigate to={`/sesion/${session.id}/resumen`} replace />;

  const news = session.mode === "news" ? (session.plan as { headline?: string; url?: string; domain?: string }) : null;
  const title = news ? t("Noticias del día", "News of the day") : String(session.plan.title ?? t("Práctica", "Practice"));
  const label = `${modeLabel(session.mode)} · ${session.planned_minutes} min`;
  const dropped = s.phase === "paused" && (s.pauseReason === "network" || s.pauseReason === "device");

  // Before starting, or paused by the learner.
  if ((s.phase === "idle" || s.phase === "paused" || s.phase === "error") && !dropped) {
    const paused = s.phase === "paused";
    return (
      <main className="screen">
        <span className="mono muted">{paused ? t(`En pausa · quedan ${fmt(s.remainingMs)}`, `Paused · ${fmt(s.remainingMs)} left`) : label}</span>
        {session.mode === "diagnostic" && !paused ? (
          <>
            <h1 className="h-xl" style={{ fontSize: 56 }}>{t("Hablemos 5 minutos", "Let's talk for 5 minutes")}</h1>
            <p className="lead">{t("Sin examen ni calificación. Solo una plática para saber cómo hablas hoy.", "No test, no grade. Just a talk to see how you speak today.")}</p>
            <div className="grid2" style={{ flex: "1 1 auto" }}>
              {diagnosticTopics().map((d, i) => (
                <div key={d.text} className="card diag-tile" style={{ background: d.bg, color: d.ink ?? C.bg, justifyContent: "space-between" }}>
                  <span className="mono">0{i + 1}</span>
                  <span className="h-sm">{d.text}</span>
                </div>
              ))}
              <div className="card surface diag-tile" style={{ alignItems: "center", justifyContent: "center" }}>
                <Mascot color={C.coral} size={100} rotate={-6} mood="oh" />
              </div>
            </div>
          </>
        ) : (
          <>
            <h1 className="h-xl">{title}</h1>
            {news?.headline && (
              <div className="card coral" style={{ flexDirection: "row", alignItems: "flex-end" }}>
                <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <span className="mono">{t("El titular", "The headline")}</span>
                  <span className="h-sm">{news.headline}</span>
                  {news.url?.startsWith("http") && (
                    <a href={news.url} target="_blank" rel="noopener noreferrer" className="mono" style={{ textDecoration: "underline" }}>
                      {t("Leer en", "Read on")} {news.domain} ↗
                    </a>
                  )}
                </span>
                <Mascot color={C.aqua} size={76} rotate={-8} mood="wow" />
              </div>
            )}
            {!news && brief(session) && (
              <div className="card coral" style={{ flexDirection: "row", alignItems: "flex-end" }}>
                <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <span className="mono">{paused ? t("Donde se quedaron", "Where you left off") : t("De qué va", "What it's about")}</span>
                  <p style={{ fontSize: 15 }}>{brief(session)}</p>
                </span>
                <Mascot color={C.aqua} size={76} rotate={-8} mood="smile" />
              </div>
            )}
            <div className="card periwinkle">
              <span className="mono">Tip</span>
              <p style={{ fontSize: 15 }}>
                {t(
                  "Habla tú la mayor parte del tiempo. Si necesitas pensar, mantén presionado el botón amarillo y no te quita la palabra.",
                  "You do most of the talking. If you need to think, hold the yellow button and your partner won't take your turn.",
                )}
              </p>
            </div>
            <div className="card surface">
              <span className="mono muted">{t("Mejor con audífonos", "Better with headphones")}</span>
              <p>{t("Se oye mejor y se mide mejor cuánto hablas tú.", "It sounds better, and your talking time is measured better.")}</p>
            </div>
            <span className="spacer" />
          </>
        )}
        {s.error === "keys_needed" ? (
          <Link to="/perfil/llaves" className="card coral" style={{ flexDirection: "row", alignItems: "center" }}>
            <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span className="mono">{t("Falta tu llave", "Your key is missing")}</span>
              <span style={{ fontSize: 15 }}>{t("Para hablar necesitas tu propia llave de OpenAI. Ponla en Tus llaves y vuelve.", "To talk you need your own OpenAI key. Add it in Your keys and come back.")}</span>
            </span>
            <Round icon="arrow" />
          </Link>
        ) : (
          s.error && <p className="error">{errorText(s.error) ?? t(`Algo falló (${s.error}).`, `Something failed (${s.error}).`)}</p>
        )}
        <div className="sticky-cta">
          <Cta tone="coral" icon="mic" onClick={() => void engine.start(s.error === "session_open_elsewhere")}>
            {paused ? t("Seguir hablando", "Keep talking") : s.error === "session_open_elsewhere" ? t("Abrirla aquí", "Open it here") : t("Empezar a hablar", "Start talking")}
          </Cta>
        </div>
        {paused && (
          <Cta tone="dark" icon={null} onClick={() => void engine.finish()}>
            {t("Terminar aquí", "End here")}
          </Cta>
        )}
        <BottomNav />
      </main>
    );
  }

  const total = s.userMs + s.tutorMs;
  const share = total ? s.userMs / total : 0.5;
  const connecting = s.phase === "connecting";
  const finishing = s.phase === "finishing" || s.phase === "finished";
  const grey = connecting || dropped || finishing;
  const live = s.phase === "live";
  const speaking = s.holding ? "holding" : s.speaker === "user" ? "user" : "";
  const status = connecting
    ? [t("Llamando a tu compañero…", "Calling your partner…"), ""]
    : dropped
      ? [t("Se cortó la conexión", "The connection dropped"), t("Lo que dijiste hasta aquí está guardado", "What you said so far is saved")]
      : finishing
        ? [t("Guardando tu sesión…", "Saving your session…"), ""]
        : s.holding
          ? [t("Pensando…", "Thinking…"), t("No te va a interrumpir mientras lo mantengas", "It won't interrupt you while you hold it")]
          : s.speaker === "tutor"
            ? [t("Tu compañero está hablando", "Your partner is talking"), t("Mantén el botón amarillo para responder después", "Hold the yellow button to answer after")]
            : [t("Te está escuchando", "It's listening to you"), t("Tómate tu tiempo. Sigue hablando.", "Take your time. Keep talking.")];
  const scale = live ? 1 + s.level * 0.25 : 1;
  const lines = s.lines.slice(-2);

  return (
    <main className="screen" style={{ height: "100dvh", minHeight: 0 }}>
      <div className="row" style={{ alignItems: "flex-start" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span className="mono muted">{modeLabel(session.mode)} · {t(`quedan ${fmt(s.remainingMs)}`, `${fmt(s.remainingMs)} left`)}</span>
          <span className="h-md clamp2">{title}</span>
        </span>
        <Tag dot={connecting ? C.mustard : dropped ? C.coral : live ? C.coral : C.muted}>
          {connecting ? t("Conectando", "Connecting") : dropped ? t("Sin conexión", "Offline") : live ? t("En vivo", "Live") : "…"}
        </Tag>
      </div>

      <div className={`stage ${grey ? "grey" : ""} ${speaking}`}>
        {connecting ? (
          <span className="dashring" />
        ) : (
          <>
            <span className="ring r1" style={{ transform: `scale(${1 + (scale - 1) * 0.5})` }} />
            <span className="ring r2" style={{ transform: `scale(${1 + (scale - 1) * 0.75})` }} />
          </>
        )}
        <span className="ring r3" style={{ transform: `scale(${scale})`, background: grey ? "#46504F" : undefined, width: connecting ? 170 : undefined, height: connecting ? 170 : undefined }} />
        <span className={`mascot ${connecting ? "breathe" : ""}`}>
          <Mascot color={C.aqua} size={130} mood={s.holding ? "calm" : s.speaker === "tutor" ? "wow" : dropped ? "oh" : "smile"} dim={dropped} />
        </span>
        <span className="status">
          <span className="mono">{status[0]}</span>
          {connecting ? (
            <span className="dots">
              <i style={{ background: C.coral }} />
              <i style={{ background: C.mustard }} />
              <i style={{ background: C.aqua }} />
            </span>
          ) : (
            status[1] && <span>{status[1]}</span>
          )}
        </span>
      </div>

      {captions && live && (
        <div className="captions">
          <span className="mono muted">{t("Subtítulos", "Captions")}</span>
          {lines.length ? lines.map((l, i) => <p key={i} style={{ color: l.who === "tutor" ? C.white : C.aqua }}>{l.text}</p>) : <p className="muted">…</p>}
        </div>
      )}

      {connecting ? (
        <>
          <div className="card periwinkle">
            <span className="mono">Tip</span>
            <p style={{ fontSize: 15 }}>{t('¿Te atoras? Di "How do you say…?" y sigue adelante.', 'Stuck? Say "How do you say…?" and keep going.')}</p>
          </div>
          <div className="room-controls">
            <button className="pillbtn grow" onClick={() => nav("/")}>{t("Cancelar", "Cancel")}</button>
            <button className="pillbtn grow end" disabled style={{ background: "#6a3d37", color: C.bg }}>{t("Conectando…", "Connecting…")}</button>
          </div>
        </>
      ) : dropped ? (
        <>
          <Cta tone="coral" icon="mic" onClick={() => void engine.start()}>{t("Reconectar", "Reconnect")}</Cta>
          <Cta tone="dark" icon={null} onClick={() => void engine.finish()}>{t("Terminar aquí", "End here")}</Cta>
        </>
      ) : (
        <>
          {session.mode === "story" ? (
            <Rounds elapsedMs={session.planned_minutes * 60_000 - s.remainingMs} />
          ) : (
          <div className="talk">
            <span className="row between">
              <span className="mono" style={{ color: C.coral }}>{t("Tú", "You")} {fmt(s.userMs)}</span>
              <span className="mono muted">{t("Meta", "Goal")} 65%</span>
              <span className="mono" style={{ color: C.aqua }}>{t("Compañero", "Partner")} {fmt(s.tutorMs)}</span>
            </span>
            <span className="bar">
              <span style={{ width: `${share * 100}%` }} />
            </span>
          </div>
          )}
          <button
            className={`hold ${s.holding ? "on" : ""}`}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              engine.hold(true);
            }}
            onPointerUp={() => engine.hold(false)}
            onPointerCancel={() => engine.hold(false)}
            onContextMenu={(e) => e.preventDefault()}
            disabled={!live}
          >
            <span className="round">
              <Icon name="hand" size={24} stroke={2} />
            </span>
            <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span className="h-sm" style={{ fontSize: 24, lineHeight: 1 }}>{s.holding ? t("Suelta para seguir", "Let go to go on") : t("Mantén para pensar", "Hold to think")}</span>
              <span style={{ fontSize: 13 }}>{t("Tu compañero espera mientras lo mantienes", "Your partner waits while you hold it")}</span>
            </span>
          </button>
          <div className="room-controls">
            <button className="pillbtn grow" onClick={() => setCaptions(!captions)} aria-pressed={captions}>
              <span className="cc" style={{ background: captions ? C.white : "transparent", color: captions ? C.bg : C.white, borderColor: C.white }}>CC</span>
              {t("Subtítulos", "Captions")}
            </button>
            <Round icon="pause" size={56} tone="dark" onClick={() => void engine.pause("user")} label={t("Pausa", "Pause")} />
            <button className="pillbtn end" onClick={() => void engine.finish()} disabled={!live}>
              {finishing ? "…" : t("Terminar", "End")}
            </button>
          </div>
        </>
      )}
    </main>
  );
}

// 4/3/2: the same story three times with less time. The partner paces the rounds out loud; these
// windows (a minute of warm-up, then 4, 3 and 2 minutes with a short pause between) only guide the eye.
const ROUNDS = [
  { len: 4, from: 0, to: 5 * 60_000 },
  { len: 3, from: 5 * 60_000, to: 8.5 * 60_000 },
  { len: 2, from: 8.5 * 60_000, to: 11 * 60_000 },
];

function Rounds({ elapsedMs }: { elapsedMs: number }) {
  const cur = ROUNDS.findIndex((r) => elapsedMs < r.to);
  const now = cur === -1 ? ROUNDS.length : cur;
  return (
    <div className="rounds">
      {ROUNDS.map((r, k) => {
        const state = k < now ? "done" : k === now ? "now" : "next";
        const left = k === now ? Math.min(r.len * 60_000, r.to - elapsedMs) : r.len * 60_000;
        return (
          <span key={k} className={`round-tile ${state}`}>
            <span className="mono">{t("Ronda", "Round")} {k + 1}</span>
            <span className="h-md">{fmt(left).replace(/^0/, "")}</span>
            <span className="mono">{state === "done" ? t("Lista", "Done") : state === "now" ? t("Ahora", "Now") : t("Sigue", "Next")}</span>
          </span>
        );
      })}
    </div>
  );
}
