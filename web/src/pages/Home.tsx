import { Link } from "react-router-dom";

export default function Home() {
  return (
    <main className="screen">
      <div className="topbar">
        <span className="brand">Ingleis</span>
        <span className="label">Fase 0</span>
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
          <span className="label">iPhone · pantalla bloqueada</span>
          <div className="row">
            <span className="title">¿Sigue escuchando el micrófono?</span>
            <span className="arrow">→</span>
          </div>
          <p>Prueba de 1 minuto desde la app instalada en tu pantalla de inicio.</p>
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
