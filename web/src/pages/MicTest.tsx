import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { deviceLabel, isStandalone } from "../lib/audio";
import { MicCheck, type MicResult } from "../lib/micCheck";

const VERDICT: Record<MicResult["verdict"], { title: string; color: string }> = {
  mic_survives: { title: "Sigue escuchando", color: "aqua" },
  mic_cut: { title: "Se corta", color: "coral" },
  inconclusive: { title: "Sin resultado", color: "mustard" },
};

export default function MicTest() {
  const check = useRef<MicCheck | null>(null);
  const [, force] = useState(0);
  const [running, setRunning] = useState(false);
  const [withAudio, setWithAudio] = useState(true);
  const [result, setResult] = useState<MicResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const start = async () => {
    setError(null);
    setResult(null);
    setSaved(false);
    const c = new MicCheck(() => force((n) => n + 1));
    check.current = c;
    try {
      await c.start(withAudio);
      setRunning(true);
    } catch {
      setError("Sin permiso de micrófono.");
    }
  };

  const stop = async () => {
    const r = await check.current!.stop();
    setRunning(false);
    setResult(r);
    try {
      await api("/v1/lab/mic-checks", {
        method: "POST",
        json: {
          device: deviceLabel().slice(0, 300),
          standalone: r.standalone,
          seconds: r.seconds,
          events: r.events,
          longest_gap_hidden_s: r.longestGapHiddenS,
          verdict: `${r.verdict}${withAudio ? "+audio" : ""}`,
        },
      });
      setSaved(true);
    } catch {
      /* the result is still on screen */
    }
  };

  const events = check.current?.events ?? [];
  return (
    <main className="screen">
      <div className="topbar">
        <Link to="/fase0" className="back">← Laboratorio</Link>
        <span className="label">{isStandalone() ? "App instalada" : "Navegador"}</span>
      </div>
      <h1>¿Te oye con la pantalla bloqueada?</h1>
      {!isStandalone() && (
        <div className="card mustard">
          <span className="label">Primero instálala</span>
          <p>
            En el iPhone abre esta página en Safari, toca Compartir → «Agregar a inicio», y abre Ingleis desde el ícono.
            Así se prueba como la vas a usar. También sirve correrla aquí para comparar.
          </p>
        </div>
      )}
      {!running && !result && (
        <>
          <div className="card coral">
            <span className="label">Cómo se hace · 1 minuto</span>
            <p>1. Toca Empezar y cuenta en voz alta en inglés: «one, two, three…».</p>
            <p>2. Sin dejar de contar, bloquea la pantalla unos 20 segundos.</p>
            <p>3. Desbloquea, vuelve a la app y toca Terminar.</p>
          </div>
          <div className="card ink">
            <span className="label">Con audio sonando</span>
            <p className="hint">Una sesión real tiene la voz del tutor sonando; iOS trata distinto a una app que reproduce audio.</p>
            <div className="chips">
              <button className={`chip ${withAudio ? "on" : ""}`} onClick={() => setWithAudio(true)}>Con tono suave</button>
              <button className={`chip ${!withAudio ? "on" : ""}`} onClick={() => setWithAudio(false)}>Solo micrófono</button>
            </div>
          </div>
          {error && <p className="error">{error}</p>}
          <button className="btn" onClick={() => void start()}>Empezar</button>
        </>
      )}
      {running && (
        <>
          <div className="card aqua">
            <span className="label">Grabando</span>
            <span className="title xl">Cuenta en voz alta y bloquea la pantalla</span>
          </div>
          <div className="card ink">
            <span className="label">Eventos</span>
            <div className="log">
              {events.map((e, i) => (
                <span key={i}>{e.t.toFixed(1)}s · {e.type}{e.detail ? ` · ${e.detail}` : ""}</span>
              ))}
            </div>
          </div>
          <button className="btn" onClick={() => void stop()}>Terminar</button>
        </>
      )}
      {result && (
        <>
          <div className={`card ${VERDICT[result.verdict].color}`}>
            <span className="label">{result.standalone ? "App instalada" : "Navegador"} · {withAudio ? "con audio" : "solo micrófono"}</span>
            <span className="title xl">{VERDICT[result.verdict].title}</span>
            <p>{result.reason}</p>
            <table>
              <tbody>
                <tr><td>Tiempo total</td><td>{result.seconds} s</td></tr>
                <tr><td>Grabación</td><td>{result.recordedSeconds?.toFixed(0) ?? "?"} s</td></tr>
                <tr><td>Pantalla bloqueada</td><td>{result.hiddenSeconds} s</td></tr>
              </tbody>
            </table>
            {result.audioUrl && <audio controls src={result.audioUrl} style={{ width: "100%" }} />}
            <p className="hint">{saved ? "Guardado en la tabla de resultados." : "No se pudo guardar; el resultado sigue aquí."}</p>
          </div>
          <div className="card ink">
            <span className="label">Eventos</span>
            <div className="log">
              {result.events.map((e, i) => (
                <span key={i}>{e.t.toFixed(1)}s · {e.type}{e.detail ? ` · ${e.detail}` : ""}</span>
              ))}
            </div>
          </div>
          <button className="btn" onClick={() => setResult(null)}>Otra vez</button>
        </>
      )}
    </main>
  );
}
