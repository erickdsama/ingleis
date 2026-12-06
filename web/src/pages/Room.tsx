import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { api, type PracticeSession } from "../api/client";
import { SessionEngine } from "../lib/sessionEngine";

const ERRORS: Record<string, string> = {
  mic_denied: "Sin permiso de micrófono. Actívalo en los ajustes del navegador.",
  connect_failed: "No se pudo conectar con la voz. Revisa las llaves del servidor e intenta otra vez.",
  session_open_elsewhere: "Esta sesión está abierta en otra pestaña o dispositivo.",
  voice_unavailable: "El proveedor de voz no respondió. Intenta en un momento.",
  voice_rate_limited: "El proveedor de voz está saturado. Intenta en un momento.",
};

function fmt(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export default function Room() {
  const { id } = useParams();
  const [session, setSession] = useState<PracticeSession | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    api<PracticeSession>(`/v1/sessions/${id}`).then(setSession).catch(() => setError(true));
  }, [id]);

  if (error) return <main className="screen"><p className="error">No encontré esta sesión.</p><Link to="/" className="btn ghost">Inicio</Link></main>;
  if (!session) return <main className="screen" />;
  return <Live session={session} />;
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

  if (session.status === "finished") return <Navigate to={`/sesion/${session.id}/resumen`} replace />;

  const total = s.userMs + s.tutorMs;
  const share = total ? s.userMs / total : 0;
  const title = String(session.plan.title ?? "Práctica");
  const orb = s.phase === "connecting" ? "connecting" : s.holding ? "holding" : s.speaker;

  if (s.phase === "idle" || s.phase === "paused" || s.phase === "error")
    return (
      <main className="screen">
        <div className="topbar">
          <Link to="/" className="back">← Inicio</Link>
          <span className="label">{session.planned_minutes} min</span>
        </div>
        <h1>{title}</h1>
        <div className="card coral">
          <span className="label">{s.phase === "paused" ? "En pausa" : "Antes de empezar"}</span>
          {s.phase === "paused" ? (
            <p>Te quedan {fmt(s.remainingMs)}. El compañero retoma donde se quedaron.</p>
          ) : (
            <>
              <p>Habla tú la mayor parte del tiempo. Si necesitas pensar, mantén presionado «Mantén para pensar» y no te va a quitar la palabra.</p>
              <p>Con audífonos suena mejor y se mide mejor.</p>
            </>
          )}
        </div>
        {s.error && <p className="error">{ERRORS[s.error] ?? `Algo falló (${s.error}).`}</p>}
        <button className="btn" onClick={() => void engine.start(s.error === "session_open_elsewhere")}>
          {s.phase === "paused" ? "Seguir" : s.error === "session_open_elsewhere" ? "Abrirla aquí" : "Empezar"}
        </button>
        {s.phase === "paused" && (
          <button className="btn ghost" onClick={() => void engine.finish()}>
            Terminar aquí
          </button>
        )}
      </main>
    );

  return (
    <main className="screen room">
      <div className="topbar">
        <span className="label">{title}</span>
        <span className="label">{fmt(s.remainingMs)}</span>
      </div>
      <div className="orb-wrap">
        <div className={`orb ${orb}`} style={{ transform: `scale(${1 + s.level * 0.35})` }} />
      </div>
      {captions && (
        <div className="captions">
          {s.lines.slice(-6).map((l, i) => (
            <div key={i} className={`bubble ${l.who}`}>{l.text}</div>
          ))}
        </div>
      )}
      <div>
        <div className="talkbar" title="Meta: tú 65% o más">
          <div className="you" style={{ width: `${share * 100}%` }} />
          <div className="them" style={{ width: `${total ? (1 - share) * 100 : 0}%` }} />
        </div>
        <div className="legend" style={{ marginTop: 6 }}>
          <span>Tú {Math.round(share * 100)}%</span>
          <span>Meta 65%</span>
        </div>
      </div>
      <button
        className={`btn ${s.holding ? "light" : "ghost"} hold`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          engine.hold(true);
        }}
        onPointerUp={() => engine.hold(false)}
        onPointerCancel={() => engine.hold(false)}
        onContextMenu={(e) => e.preventDefault()}
        disabled={s.phase !== "live"}
      >
        {s.holding ? "Pensando… suelta para seguir" : "Mantén para pensar"}
      </button>
      <div className="controls">
        <button className="btn ghost" onClick={() => setCaptions(!captions)}>{captions ? "Sin texto" : "Subtítulos"}</button>
        <button className="btn ghost" onClick={() => void engine.pause("user")} disabled={s.phase !== "live"}>Pausa</button>
      </div>
      <button className="btn" onClick={() => void engine.finish()} disabled={s.phase !== "live"}>
        {s.phase === "connecting" ? "Conectando…" : s.phase === "finishing" ? "Cerrando…" : "Terminar"}
      </button>
    </main>
  );
}
