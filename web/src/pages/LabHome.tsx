import { Link } from "react-router-dom";
import { MicGate } from "../components/MicGate";
import { useMicPermission } from "../lib/micPermission";

export default function LabHome() {
  const mic = useMicPermission();
  if (mic.state !== "granted") return <MicGate state={mic.state} onRequest={() => void mic.request()} />;
  return (
    <main className="screen">
      <div className="topbar">
        <Link to="/perfil" className="back">← Perfil</Link>
        <span className="label">Laboratorio · fase 0</span>
      </div>
      <h1>
        Antes de construir,
        <br />
        elige la voz
      </h1>
      <p className="lead">Tres voces, la misma plática, sin saber cuál es cuál. Al final se revela y decides con datos.</p>
      <div className="stack">
        <Link to="/lab" className="card coral link">
          <span className="label">Prueba a ciegas · 3 voces</span>
          <div className="row">
            <span className="title xl">Habla con
              <br />
              la voz A, B y C</span>
            <span className="arrow">→</span>
          </div>
          <p>Unos 10 minutos con cada una. Usa audífonos.</p>
        </Link>
        <Link to="/mic" className="card aqua link">
          <span className="label">Solo iPhone · opcional</span>
          <div className="row">
            <span className="title">¿Te sigue oyendo con la pantalla apagada?</span>
            <span className="arrow">→</span>
          </div>
          <p>No es para dar permiso: revisa si puedes practicar con el teléfono bloqueado y audífonos.</p>
        </Link>
        <Link to="/results" className="card mustard link">
          <span className="label">Resultados</span>
          <div className="row">
            <span className="title">Tabla de la prueba</span>
            <span className="arrow">→</span>
          </div>
        </Link>
      </div>
    </main>
  );
}

