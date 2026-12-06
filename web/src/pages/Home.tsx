import { Link } from "react-router-dom";
import { useMicPermission } from "../lib/micPermission";

export default function Home() {
  const mic = useMicPermission();
  if (mic.state !== "granted") return <MicGate state={mic.state} onRequest={() => void mic.request()} />;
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

function MicGate({ state, onRequest }: { state: string; onRequest: () => void }) {
  return (
    <main className="screen">
      <div className="topbar">
        <span className="brand">Ingleis</span>
      </div>
      <h1>
        Aquí se
        <br />
        habla
      </h1>
      <p className="lead">Todo en Ingleis es de voz, así que necesitamos tu micrófono desde el principio. Solo se pide una vez.</p>
      {state === "denied" ? (
        <div className="card coral">
          <span className="label">Micrófono bloqueado</span>
          <p>
            Lo bloqueaste para este sitio. En iPhone: Ajustes → Safari → Micrófono → Permitir (o el ícono «aA» en la
            barra de Safari). En Chrome: el candado junto a la dirección → Micrófono → Permitir. Luego recarga.
          </p>
        </div>
      ) : state === "unsupported" ? (
        <div className="card mustard">
          <span className="label">{window.isSecureContext ? "Sin micrófono" : "Falta HTTPS"}</span>
          {window.isSecureContext ? (
            <p>Este navegador no da acceso al micrófono. Prueba con Safari o Chrome.</p>
          ) : (
            <>
              <p>
                Estás entrando por <code>{location.origin}</code>. El teléfono solo presta el micrófono a páginas
                con HTTPS (o a localhost en la misma computadora).
              </p>
              <p>
                En tu computadora corre <code>docker compose --profile phone up</code> y abre en el teléfono la
                dirección <code>https://….trycloudflare.com</code> que sale en la terminal.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="card aqua">
          <span className="label">Un solo paso</span>
          <span className="title xl">Activa el micrófono</span>
          <p>Lo usamos solo mientras practicas. Tu voz va directo a la voz que elijas y a tu propio servidor.</p>
        </div>
      )}
      {state !== "unsupported" && (
        <button className="btn" onClick={state === "denied" ? () => location.reload() : onRequest}>
          {state === "denied" ? "Ya lo permití, recargar" : "Permitir micrófono"}
        </button>
      )}
    </main>
  );
}
