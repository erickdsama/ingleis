import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ApiError, api, type Meeting as MeetingT } from "../api/client";
import { auth } from "../lib/auth";
import { BottomNav, Cta, Icon, Mascot, TopTitle, C } from "../components/ui";

const VOICE_COLORS = [C.coral, C.aqua, C.mustard, C.periwinkle, C.white, "#9FD47A", "#F2A8D8", "#8FC1FF"];

function minutes(ms: number) {
  const m = ms / 60000;
  return m < 1 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(m)} min`;
}

const FAILED: Record<string, string> = {
  too_long: "La grabación dura más de 2 horas. Recórtala y súbela otra vez.",
  unreadable: "No pude leer ese archivo. Prueba exportar solo el audio (m4a o mp3).",
  no_speech: "No encontré voces en la grabación. ¿Es el archivo correcto?",
};

/** An uploaded meeting: waiting for the transcript, then "which voice is you?". Once chosen, the
 * usual session summary takes over. */
export default function Meeting() {
  const { id } = useParams();
  const nav = useNavigate();
  const [m, setM] = useState<MeetingT | null>(null);
  const [missing, setMissing] = useState(false);
  const [mine, setMine] = useState<Set<number>>(new Set());
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seeded = useRef(false);

  const load = useCallback(async () => {
    try {
      const x = await api<MeetingT>(`/v1/meetings/${id}`);
      setM(x);
      if (x.chosen !== null || x.status === "evaluating" || x.status === "evaluated") nav(`/sesion/${id}/resumen`, { replace: true });
      if (x.status === "choose_speaker" && !seeded.current) {
        seeded.current = true;
        if (x.guess !== null) setMine(new Set([x.guess]));
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setMissing(true);
    }
  }, [id, nav]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (m?.status !== "transcribing") return;
    const t = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(t);
  }, [m?.status, load]);

  if (missing)
    return (
      <main className="screen">
        <TopTitle title="Tu junta" />
        <div className="card surface"><p>Esta junta ya no existe.</p></div>
        <span className="spacer" />
        <Cta to="/practicar/junta">Subir otra</Cta>
        <BottomNav />
      </main>
    );
  if (!m) return <main className="screen" />;

  const remove = async () => {
    setBusy(true);
    try {
      await api(`/v1/meetings/${id}`, { method: "DELETE" });
      nav("/practicar/junta", { replace: true });
    } catch {
      setBusy(false);
    }
  };

  if (m.status === "transcribing")
    return (
      <main className="screen">
        <TopTitle title="Tu junta" />
        <div className="card coral big" style={{ flexDirection: "row", alignItems: "center" }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="mono">{m.title}</span>
            <span className="h-md">Escuchando la junta completa</span>
          </span>
          <Mascot color={C.aqua} size={80} rotate={-8} mood="calm" />
        </div>
        <div className="card surface" style={{ gap: 12 }}>
          <span className="mono muted">Transcribiendo y separando voces</span>
          <p style={{ fontSize: 15, lineHeight: 1.45 }}>
            Se hace en tu propio servidor, así que una junta de una hora puede tardar un buen rato. Puedes salir: la
            encuentras en Progreso.
          </p>
          <span className="breathe" style={{ height: 8, borderRadius: 4, background: C.mustard, width: "60%" }} />
        </div>
        <span className="spacer" />
        <BottomNav />
      </main>
    );

  if (m.status === "failed")
    return (
      <main className="screen">
        <TopTitle title="Ups" />
        <div className="card coral big">
          <span className="mono">No se pudo transcribir</span>
          <p style={{ fontSize: 15 }}>{FAILED[m.error ?? ""] ?? "El servicio de audio no respondió. Puedes intentarlo otra vez."}</p>
        </div>
        <span className="spacer" />
        <div className="cta-row">
          <Cta tone="dark" icon={null} disabled={busy} onClick={() => void remove()}>Borrar</Cta>
          {!FAILED[m.error ?? ""] && (
            <Cta
              tone="white"
              icon="review"
              disabled={busy}
              onClick={() => void api<MeetingT>(`/v1/meetings/${id}/retry`, { method: "POST" }).then(setM).catch(() => setError("Ya no tengo la grabación. Súbela otra vez."))}
            >
              Reintentar
            </Cta>
          )}
        </div>
        {error && <p className="error">{error}</p>}
        <BottomNav />
      </main>
    );

  // choose_speaker
  const toggle = (v: number) =>
    setMine((s) => {
      const n = new Set(s);
      if (n.has(v)) n.delete(v);
      else n.add(v);
      return n;
    });
  const myLines = m.lines.filter((l) => mine.has(l.speaker));
  const kept = myLines.filter((l) => !excluded.has(l.i));
  const choose = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/v1/meetings/${id}/choose`, { method: "POST", json: { speakers: [...mine], exclude: [...excluded] } });
      nav(`/sesion/${id}/resumen`, { replace: true });
    } catch {
      setBusy(false);
      setError("No pude guardar tu elección. Inténtalo otra vez.");
    }
  };

  return (
    <main className="screen">
      <TopTitle title="¿Cuál eres tú?" />
      <p className="lead" style={{ fontSize: 15, lineHeight: 1.4 }}>
        {m.audio
          ? "Escucha un pedacito de cada voz y marca la tuya. Si te separé en dos, marca las dos."
          : "La grabación ya se borró, pero puedes elegir por lo que dijo cada voz."}
      </p>
      <div className="answers">
        {m.speakers.map((sp) => {
          const on = mine.has(sp.id);
          return (
            <div
              key={sp.id}
              role="button"
              tabIndex={0}
              aria-pressed={on}
              className={`answer${on ? " on" : ""}`}
              onClick={() => toggle(sp.id)}
              onKeyDown={(e) => e.key === "Enter" && toggle(sp.id)}
              style={{ cursor: "pointer", alignItems: "flex-start" }}
            >
              {m.audio ? <PlayVoice url={`/v1/meetings/${id}/speakers/${sp.id}/audio`} color={VOICE_COLORS[sp.id % VOICE_COLORS.length]} /> : (
                <span style={{ width: 40, height: 40, borderRadius: 20, flex: "none", background: VOICE_COLORS[sp.id % VOICE_COLORS.length] }} />
              )}
              <span className="answer-text" style={{ gap: 4 }}>
                <span className="row" style={{ gap: 8 }}>
                  <span className="answer-title" style={{ fontSize: 20 }}>Voz {sp.id + 1}</span>
                  {m.guess === sp.id && <span className="mono" style={{ fontSize: 10, padding: "3px 8px", borderRadius: 10, background: on ? C.bg : C.aqua, color: on ? C.white : C.bg }}>{m.confident ? "Creo que eres tú" : "Tal vez tú"}</span>}
                </span>
                <small className="mono" style={{ fontSize: 11 }}>{minutes(sp.talk_ms)} · {sp.lines} frases</small>
                {sp.sample_text && <span className="clamp2" style={{ fontSize: 14, opacity: 0.85 }}>“{sp.sample_text}”</span>}
              </span>
              <span className="check" style={{ visibility: on ? "visible" : "hidden" }}><Icon name="check" size={16} stroke={3} /></span>
            </div>
          );
        })}
      </div>

      {myLines.length > 0 && (
        <details className="card surface">
          <summary className="mono muted" style={{ cursor: "pointer" }}>Revisar tus frases ({kept.length})</summary>
          <p className="muted" style={{ fontSize: 13, paddingTop: 6 }}>Quita las que no dijiste tú.</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingTop: 6, maxHeight: 320, overflowY: "auto" }}>
            {myLines.map((l) => {
              const out = excluded.has(l.i);
              return (
                <label key={l.i} className="row" style={{ alignItems: "flex-start", fontSize: 14, opacity: out ? 0.45 : 1 }}>
                  <input
                    type="checkbox"
                    checked={!out}
                    onChange={() =>
                      setExcluded((s) => {
                        const n = new Set(s);
                        if (n.has(l.i)) n.delete(l.i);
                        else n.add(l.i);
                        return n;
                      })
                    }
                    style={{ marginTop: 3, accentColor: C.aqua }}
                  />
                  <span style={{ textDecoration: out ? "line-through" : "none" }}>{l.text}</span>
                </label>
              );
            })}
          </div>
        </details>
      )}
      {error && <p className="error">{error}</p>}
      <span className="spacer" />
      <span className="row between" style={{ padding: "0 6px" }}>
        <span className="mono muted" style={{ fontSize: 11 }}>Al elegir se borra la grabación</span>
        <button type="button" className="mono" disabled={busy} onClick={() => void remove()} style={{ background: "none", border: 0, color: C.coral, fontSize: 11, padding: 6 }}>
          Borrar junta
        </button>
      </span>
      <div className="sticky-cta">
        <Cta tone="white" icon="arrow" disabled={busy || kept.length === 0} onClick={() => void choose()}>
          {busy ? "Guardando…" : `Analizar ${kept.length} frases`}
        </Cta>
      </div>
      <BottomNav />
    </main>
  );
}

/** Round play button for a voice sample (fetched with the login token, then played from memory). */
function PlayVoice({ url, color }: { url: string; color: string }) {
  const [state, setState] = useState<"idle" | "loading" | "playing" | "error">("idle");
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => audio.current?.pause(), []);
  const play = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (state === "playing") {
      audio.current?.pause();
      setState("idle");
      return;
    }
    try {
      if (!audio.current) {
        setState("loading");
        const r = await fetch(url, { headers: { Authorization: `Bearer ${auth.token() ?? ""}` } });
        if (!r.ok) throw new Error(String(r.status));
        audio.current = new Audio(URL.createObjectURL(await r.blob()));
        audio.current.onended = () => setState("idle");
      }
      audio.current.currentTime = 0;
      await audio.current.play();
      setState("playing");
    } catch {
      setState("error");
    }
  };
  return (
    <button
      type="button"
      onClick={(e) => void play(e)}
      aria-label="Escuchar esta voz"
      style={{ width: 40, height: 40, borderRadius: 20, border: 0, flex: "none", background: color, color: C.bg, display: "flex", alignItems: "center", justifyContent: "center", opacity: state === "error" ? 0.4 : 1 }}
    >
      <Icon name={state === "playing" ? "pause" : "play"} size={16} stroke={2.6} />
    </button>
  );
}
