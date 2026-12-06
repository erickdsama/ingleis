import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type PracticeSession } from "../api/client";

const MODE_NAMES: Record<string, string> = {
  diagnostic: "Diagnóstico",
  today: "Sesión de hoy",
  news: "Temas del día",
  situation: "Situación de trabajo",
  structures: "Estructuras",
  story: "Historia 4/3/2",
  free: "Plática libre",
};

export default function History() {
  const [items, setItems] = useState<PracticeSession[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    api<PracticeSession[]>("/v1/sessions").then(setItems).catch(() => setError(true));
  }, []);

  return (
    <main className="screen">
      <div className="topbar">
        <Link to="/" className="back">← Inicio</Link>
        <span className="label">Historial</span>
      </div>
      <h1>Lo que has hablado</h1>
      {error && <p className="error">No pude cargar el historial.</p>}
      {items && items.length === 0 && (
        <div className="card aqua">
          <span className="label">Todavía nada</span>
          <span className="title">Tu primera plática aparecerá aquí</span>
          <p>Con cuánto hablaste tú, cuánto el tutor y lo que salió en el repaso.</p>
        </div>
      )}
      {items && items.length > 0 && (
        <div className="card ink">
          {items.map((s) => {
            const total = s.user_speech_ms + s.tutor_speech_ms;
            return (
              <Link key={s.id} to={s.status === "finished" ? `/sesion/${s.id}/resumen` : `/sesion/${s.id}`} className="list-item">
                <div>
                  <div style={{ fontWeight: 600 }}>{MODE_NAMES[s.mode] ?? s.mode}</div>
                  <div className="label">{new Date(s.started_at ?? s.created_at).toLocaleDateString()}</div>
                </div>
                <div className="label">
                  {s.status === "paused" ? "En pausa · " : ""}{Math.round(s.active_ms / 60000)} min{total ? ` · tú ${Math.round((s.user_speech_ms / total) * 100)}%` : ""}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </main>
  );
}
