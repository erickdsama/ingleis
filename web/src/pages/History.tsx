import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type PracticeSession } from "../api/client";
import { BottomNav, Mascot, TopTitle, C } from "../components/ui";

const MODE_NAMES: Record<string, string> = {
  diagnostic: "Diagnóstico",
  today: "Sesión de hoy",
  news: "Noticias",
  situation: "Situación",
  structures: "Estructuras",
  story: "Historia 4/3/2",
  free: "Plática libre",
};
const COLORS = [C.coral, C.aqua, C.mustard, C.periwinkle];
const DONE = new Set(["finished", "evaluating", "evaluated", "failed"]);

export default function History() {
  const [items, setItems] = useState<PracticeSession[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    api<PracticeSession[]>("/v1/sessions").then(setItems).catch(() => setError(true));
  }, []);

  const done = (items ?? []).filter((s) => DONE.has(s.status));
  const minutes = Math.round(done.reduce((a, s) => a + s.active_ms, 0) / 60000);
  const speaking = Math.round(done.reduce((a, s) => a + s.user_speech_ms, 0) / 60000);

  return (
    <main className="screen">
      <TopTitle title="Progreso" />
      {error && <p className="error">No pude cargar tu historial.</p>}
      <div className="grid2">
        <div className="card mustard tile">
          <span className="big-num">{minutes}</span>
          <span>minutos practicados</span>
        </div>
        <div className="card aqua tile">
          <span className="big-num">{speaking}</span>
          <span>minutos hablando tú</span>
        </div>
      </div>
      {items && items.length === 0 && (
        <div className="card periwinkle" style={{ flexDirection: "row", alignItems: "flex-end" }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="mono">Todavía nada</span>
            <span className="h-sm">Tu primera plática aparece aquí</span>
          </span>
          <Mascot color={C.aqua} size={70} mood="smile" />
        </div>
      )}
      {items && items.length > 0 && (
        <div className="card surface" style={{ paddingTop: 10, paddingBottom: 6 }}>
          <span className="mono muted" style={{ paddingTop: 6 }}>Tus sesiones</span>
          {items.map((s, i) => {
            const total = s.user_speech_ms + s.tutor_speech_ms;
            return (
              <Link key={s.id} to={DONE.has(s.status) ? `/sesion/${s.id}/resumen` : `/sesion/${s.id}`} className="list-row">
                <span className="row" style={{ gap: 10 }}>
                  <span style={{ width: 10, height: 10, borderRadius: 5, background: COLORS[i % COLORS.length], flex: "none" }} />
                  <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ fontWeight: 600 }}>{String(s.plan.title ?? MODE_NAMES[s.mode] ?? s.mode)}</span>
                    <span className="mono muted" style={{ fontSize: 11 }}>
                      {MODE_NAMES[s.mode] ?? s.mode} · {new Date(s.started_at ?? s.created_at).toLocaleDateString()}
                    </span>
                  </span>
                </span>
                <span className="mono" style={{ fontSize: 11, textAlign: "right", flex: "none" }}>
                  {s.status === "paused" ? "En pausa · " : ""}
                  {Math.round(s.active_ms / 60000)} min{total ? ` · tú ${Math.round((s.user_speech_ms / total) * 100)}%` : ""}
                </span>
              </Link>
            );
          })}
        </div>
      )}
      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
