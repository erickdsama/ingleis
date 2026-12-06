import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { api, type PracticeSession } from "../api/client";
import { Cta, Mascot, Round, C } from "../components/ui";

function mins(ms: number) {
  return (ms / 60000).toFixed(1).replace(/\.0$/, "");
}

export default function Summary() {
  const { id } = useParams();
  const [s, setS] = useState<PracticeSession | null>(null);

  useEffect(() => {
    api<PracticeSession>(`/v1/sessions/${id}`).then(setS).catch(() => undefined);
  }, [id]);

  if (!s) return <main className="screen" />;
  const total = s.user_speech_ms + s.tutor_speech_ms;
  const share = total ? Math.round((s.user_speech_ms / total) * 100) : null;
  const good = share !== null && share >= 65;
  return (
    <main className="screen">
      <div className="top-title">
        <Round icon="back" to="/" label="Inicio" />
        <h1 className="h-lg">¡Listo!</h1>
      </div>
      <div className="card mustard" style={{ flexDirection: "row", alignItems: "center", borderRadius: 30, padding: 20 }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="mono">{String(s.plan.title ?? "Sesión")} · {Math.max(1, Math.round(s.active_ms / 60000))} min</span>
          <span className="h-md">{share !== null ? `Hablaste ${share}% del tiempo` : "Sesión guardada"}</span>
        </span>
        <Mascot color={C.aqua} size={88} rotate={-8} mood={good ? "smile" : "oh"} />
      </div>
      <div className="grid2">
        <div className="card aqua tile">
          <span className="mono">Hablaste tú</span>
          <span className="h-md">{mins(s.user_speech_ms)} min</span>
        </div>
        <div className="card coral tile">
          <span className="mono">Meta</span>
          <span className="h-md">{good ? "Cumplida: 65% o más" : "Tú 65% o más"}</span>
        </div>
      </div>
      <div className="card surface">
        <span className="mono muted">Esta sesión</span>
        <div className="stat-row"><span>Tiempo activo</span><b>{mins(s.active_ms)} min</b></div>
        <div className="stat-row"><span>Hablaste tú</span><b style={{ color: C.coral }}>{mins(s.user_speech_ms)} min</b></div>
        <div className="stat-row"><span>Habló tu compañero</span><b style={{ color: C.aqua }}>{mins(s.tutor_speech_ms)} min</b></div>
      </div>
      <div className="card periwinkle">
        <span className="mono">Tu repaso · muy pronto</span>
        <span className="h-sm">Tus correcciones, muletillas y pausas</span>
        <p>Tu audio quedó guardado. Las correcciones salen de él en cuanto llegue el evaluador.</p>
      </div>
      <span className="spacer" />
      <Cta to="/">Volver al inicio</Cta>
    </main>
  );
}
