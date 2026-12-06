import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type PracticeSession } from "../api/client";

export default function Summary() {
  const { id } = useParams();
  const [s, setS] = useState<PracticeSession | null>(null);

  useEffect(() => {
    api<PracticeSession>(`/v1/sessions/${id}`).then(setS).catch(() => undefined);
  }, [id]);

  if (!s) return <main className="screen" />;
  const total = s.user_speech_ms + s.tutor_speech_ms;
  const share = total ? Math.round((s.user_speech_ms / total) * 100) : null;
  return (
    <main className="screen">
      <div className="topbar">
        <Link to="/" className="back">← Inicio</Link>
        <span className="label">Resumen</span>
      </div>
      <h1>{share !== null && share >= 65 && s.active_ms >= 60_000 ? "Hablaste un montón" : "Sesión terminada"}</h1>
      <div className="card aqua">
        <span className="label">{String(s.plan.title ?? "")}</span>
        <table>
          <tbody>
            <tr><td>Tiempo</td><td>{Math.round(s.active_ms / 60000)} min</td></tr>
            <tr><td>Hablaste tú</td><td>{share !== null ? `${share}%` : "—"} (meta 65%)</td></tr>
            <tr><td>Minutos hablando</td><td>{(s.user_speech_ms / 60000).toFixed(1)}</td></tr>
          </tbody>
        </table>
      </div>
      <div className="card mustard">
        <span className="label">Repaso</span>
        <p>Tu audio quedó guardado. El repaso con tus 3 correcciones, muletillas y pausas llega con el evaluador, en la siguiente entrega.</p>
      </div>
      <Link to="/" className="btn" style={{ textAlign: "center" }}>Listo</Link>
    </main>
  );
}
