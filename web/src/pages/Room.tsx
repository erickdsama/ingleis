import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { api, type PracticeSession } from "../api/client";
import { BottomNav, Cta, Icon, Mascot, Round, Tag, C } from "../components/ui";
import { SessionEngine } from "../lib/sessionEngine";

const ERRORS: Record<string, string> = {
  mic_denied: "Sin permiso de micrófono. Actívalo en los ajustes del navegador.",
  connect_failed: "No se pudo conectar con la voz. Revisa tus llaves en Perfil e intenta otra vez.",
  session_open_elsewhere: "Esta sesión está abierta en otra pestaña o dispositivo.",
  voice_unavailable: "El proveedor de voz no respondió. Intenta en un momento.",
  voice_rate_limited: "El proveedor de voz está saturado. Intenta en un momento.",
};

const MODE_LABEL: Record<string, string> = {
  diagnostic: "Diagnóstico",
  situation: "Situación",
  structures: "Estructuras",
  story: "Historia 4/3/2",
  free: "Plática libre",
  news: "Noticias",
  today: "Sesión de hoy",
};

const DIAGNOSTIC_TOPICS = [
  { t: "Cuéntame de tu trabajo", bg: C.aqua },
  { t: "Un problema que resolviste", bg: C.mustard },
  { t: "Tus planes para el próximo año", bg: C.periwinkle, ink: C.white },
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
        <p className="error">No encontré esta sesión.</p>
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
  const title = news ? "Noticias del día" : String(session.plan.title ?? "Práctica");
  const label = `${MODE_LABEL[session.mode] ?? session.mode} · ${session.planned_minutes} min`;
  const dropped = s.phase === "paused" && (s.pauseReason === "network" || s.pauseReason === "device");

  // Before starting, or paused by the learner.
  if ((s.phase === "idle" || s.phase === "paused" || s.phase === "error") && !dropped) {
    const paused = s.phase === "paused";
    return (
      <main className="screen">
        <span className="mono muted">{paused ? `En pausa · quedan ${fmt(s.remainingMs)}` : label}</span>
        {session.mode === "diagnostic" && !paused ? (
          <>
            <h1 className="h-xl" style={{ fontSize: 56 }}>Hablemos 5 minutos</h1>
            <p className="lead">Sin examen ni calificación. Solo una plática para saber cómo hablas hoy.</p>
            <div className="grid2" style={{ flex: "1 1 auto" }}>
              {DIAGNOSTIC_TOPICS.map((t, i) => (
                <div key={t.t} className="card diag-tile" style={{ background: t.bg, color: t.ink ?? C.bg, justifyContent: "space-between" }}>
                  <span className="mono">0{i + 1}</span>
                  <span className="h-sm">{t.t}</span>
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
                  <span className="mono">El titular</span>
                  <span className="h-sm">{news.headline}</span>
                  {news.url?.startsWith("http") && (
                    <a href={news.url} target="_blank" rel="noopener noreferrer" className="mono" style={{ textDecoration: "underline" }}>
                      Leer en {news.domain} ↗
                    </a>
                  )}
                </span>
                <Mascot color={C.aqua} size={76} rotate={-8} mood="wow" />
              </div>
            )}
            {!news && brief(session) && (
              <div className="card coral" style={{ flexDirection: "row", alignItems: "flex-end" }}>
                <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <span className="mono">{paused ? "Donde se quedaron" : "De qué va"}</span>
                  <p style={{ fontSize: 15 }}>{brief(session)}</p>
                </span>
                <Mascot color={C.aqua} size={76} rotate={-8} mood="smile" />
              </div>
            )}
            <div className="card periwinkle">
              <span className="mono">Tip</span>
              <p style={{ fontSize: 15 }}>
                Habla tú la mayor parte del tiempo. Si necesitas pensar, mantén presionado el botón amarillo y no te quita la palabra.
              </p>
            </div>
            <div className="card surface">
              <span className="mono muted">Mejor con audífonos</span>
              <p>Se oye mejor y se mide mejor cuánto hablas tú.</p>
            </div>
            <span className="spacer" />
          </>
        )}
        {s.error === "keys_needed" ? (
          <Link to="/perfil/llaves" className="card coral" style={{ flexDirection: "row", alignItems: "center" }}>
            <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span className="mono">Falta tu llave</span>
              <span style={{ fontSize: 15 }}>Para hablar necesitas tu propia llave de OpenAI. Ponla en Tus llaves y vuelve.</span>
            </span>
            <Round icon="arrow" />
          </Link>
        ) : (
          s.error && <p className="error">{ERRORS[s.error] ?? `Algo falló (${s.error}).`}</p>
        )}
        <div className="sticky-cta">
          <Cta tone="coral" icon="mic" onClick={() => void engine.start(s.error === "session_open_elsewhere")}>
            {paused ? "Seguir hablando" : s.error === "session_open_elsewhere" ? "Abrirla aquí" : "Empezar a hablar"}
          </Cta>
        </div>
        {paused && (
          <Cta tone="dark" icon={null} onClick={() => void engine.finish()}>
            Terminar aquí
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
    ? ["Llamando a tu compañero…", ""]
    : dropped
      ? ["Se cortó la conexión", "Lo que dijiste hasta aquí está guardado"]
      : finishing
        ? ["Guardando tu sesión…", ""]
        : s.holding
          ? ["Pensando…", "No te va a interrumpir mientras lo mantengas"]
          : s.speaker === "tutor"
            ? ["Tu compañero está hablando", "Mantén el botón amarillo para responder después"]
            : ["Te está escuchando", "Tómate tu tiempo. Sigue hablando."];
  const scale = live ? 1 + s.level * 0.25 : 1;
  const lines = s.lines.slice(-2);

  return (
    <main className="screen" style={{ height: "100dvh", minHeight: 0 }}>
      <div className="row" style={{ alignItems: "flex-start" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span className="mono muted">{MODE_LABEL[session.mode] ?? session.mode} · quedan {fmt(s.remainingMs)}</span>
          <span className="h-md clamp2">{title}</span>
        </span>
        <Tag dot={connecting ? C.mustard : dropped ? C.coral : live ? C.coral : C.muted}>
          {connecting ? "Conectando" : dropped ? "Sin conexión" : live ? "En vivo" : "…"}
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
          <span className="mono muted">Subtítulos</span>
          {lines.length ? lines.map((l, i) => <p key={i} style={{ color: l.who === "tutor" ? C.white : C.aqua }}>{l.text}</p>) : <p className="muted">…</p>}
        </div>
      )}

      {connecting ? (
        <>
          <div className="card periwinkle">
            <span className="mono">Tip</span>
            <p style={{ fontSize: 15 }}>¿Te atoras? Di "How do you say…?" y sigue adelante.</p>
          </div>
          <div className="room-controls">
            <button className="pillbtn grow" onClick={() => nav("/")}>Cancelar</button>
            <button className="pillbtn grow end" disabled style={{ background: "#6a3d37", color: C.bg }}>Conectando…</button>
          </div>
        </>
      ) : dropped ? (
        <>
          <Cta tone="coral" icon="mic" onClick={() => void engine.start()}>Reconectar</Cta>
          <Cta tone="dark" icon={null} onClick={() => void engine.finish()}>Terminar aquí</Cta>
        </>
      ) : (
        <>
          {session.mode === "story" ? (
            <Rounds elapsedMs={session.planned_minutes * 60_000 - s.remainingMs} />
          ) : (
          <div className="talk">
            <span className="row between">
              <span className="mono" style={{ color: C.coral }}>Tú {fmt(s.userMs)}</span>
              <span className="mono muted">Meta 65%</span>
              <span className="mono" style={{ color: C.aqua }}>Compañero {fmt(s.tutorMs)}</span>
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
              <span className="h-sm" style={{ fontSize: 24, lineHeight: 1 }}>{s.holding ? "Suelta para seguir" : "Mantén para pensar"}</span>
              <span style={{ fontSize: 13 }}>Tu compañero espera mientras lo mantienes</span>
            </span>
          </button>
          <div className="room-controls">
            <button className="pillbtn grow" onClick={() => setCaptions(!captions)} aria-pressed={captions}>
              <span className="cc" style={{ background: captions ? C.white : "transparent", color: captions ? C.bg : C.white, borderColor: C.white }}>CC</span>
              Subtítulos
            </button>
            <Round icon="pause" size={56} tone="dark" onClick={() => void engine.pause("user")} label="Pausa" />
            <button className="pillbtn end" onClick={() => void engine.finish()} disabled={!live}>
              {finishing ? "…" : "Terminar"}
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
            <span className="mono">Ronda {k + 1}</span>
            <span className="h-md">{fmt(left).replace(/^0/, "")}</span>
            <span className="mono">{state === "done" ? "Lista" : state === "now" ? "Ahora" : "Sigue"}</span>
          </span>
        );
      })}
    </div>
  );
}
