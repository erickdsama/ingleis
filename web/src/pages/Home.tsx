import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Today, type UserProfile } from "../api/client";
import { MicGate } from "../components/MicGate";
import { useMicPermission } from "../lib/micPermission";

const MODES = [
  { id: "news", title: "Temas del día", detail: "Una noticia y tu opinión", color: "coral" },
  { id: "situation", title: "Situaciones", detail: "Role-play de trabajo", color: "aqua" },
  { id: "structures", title: "Estructuras", detail: "Practica una forma", color: "mustard" },
  { id: "story", title: "Historia 4/3/2", detail: "La misma, más rápido", color: "lavender" },
];

export default function Home({ profile }: { profile: UserProfile }) {
  const mic = useMicPermission();
  const [today, setToday] = useState<Today | null>(null);
  const [minutes, setMinutes] = useState(15);

  useEffect(() => {
    api<Today>("/v1/today").then(setToday).catch(() => undefined);
  }, []);

  if (mic.state !== "granted") return <MicGate state={mic.state} onRequest={() => void mic.request()} />;

  return (
    <main className="screen">
      <div className="topbar">
        <span className="brand">Ingleis</span>
        <Link to="/perfil" className="avatar" aria-label="Perfil">
          {(profile.role ?? "?").trim().charAt(0).toUpperCase()}
        </Link>
      </div>
      <h1>
        Sesión
        <br />
        de hoy
      </h1>
      <div className="card coral">
        <span className="label">
          {today ? `${today.minutes} min${today.reviews ? ` · ${today.reviews} repasos` : ""}` : "…"}
        </span>
        <div className="row">
          <span className="title xl">{today?.title ?? " "}</span>
          <button className="arrow" disabled title="Llega con las sesiones de voz">→</button>
        </div>
        <p>{today?.detail}</p>
        <p className="hint">Las sesiones de voz llegan en la siguiente entrega.</p>
      </div>

      <div className="row-links" style={{ paddingTop: 12 }}>
        <span className="label">Practicar por mi cuenta</span>
        <span className="label">Pronto</span>
      </div>
      <div className="chips" style={{ padding: "0 6px" }}>
        {[15, 30, 45].map((m) => (
          <button key={m} className={`chip ${minutes === m ? "on" : ""}`} onClick={() => setMinutes(m)}>
            {m} min
          </button>
        ))}
      </div>
      <div className="grid2">
        {MODES.map((m) => (
          <div key={m.id} className={`card ${m.color} soon`}>
            <span className="title">{m.title}</span>
            <span className="label">{m.detail}</span>
          </div>
        ))}
      </div>
      <div className="card ink soon">
        <span className="label">Plática libre</span>
        <p>Con 3 temas sugeridos de lo que te interesa.</p>
      </div>
      <Link to="/historial" className="card ink link">
        <div className="row">
          <span className="title">Historial</span>
          <span className="arrow">→</span>
        </div>
      </Link>
    </main>
  );
}
