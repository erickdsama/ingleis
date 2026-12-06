import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type PracticeSession, type Today, type UserProfile } from "../api/client";
import { MicGate } from "../components/MicGate";
import { useMicPermission } from "../lib/micPermission";

const MODES = [
  { id: "situation", title: "Situaciones", detail: "Role-play de trabajo", color: "aqua" },
  { id: "news", title: "Temas del día", detail: "Pronto: noticias de tus temas", color: "coral", soon: true },
  { id: "story", title: "Historia 4/3/2", detail: "La misma, más rápido", color: "lavender" },
  { id: "structures", title: "Estructuras", detail: "Practica una forma", color: "mustard" },
];

export default function Home({ profile }: { profile: UserProfile }) {
  const mic = useMicPermission();
  const [today, setToday] = useState<Today | null>(null);
  const [minutes, setMinutes] = useState(15);
  const [busy, setBusy] = useState(false);
  const nav = useNavigate();

  const go = async (mode: string, planned: number) => {
    setBusy(true);
    try {
      const s = await api<PracticeSession>("/v1/sessions", { method: "POST", json: { mode, planned_minutes: planned } });
      nav(`/sesion/${s.id}`);
    } catch {
      setBusy(false);
    }
  };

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
          <button className="arrow" disabled={!today || busy} onClick={() => today && void go(today.mode, today.minutes)}>→</button>
        </div>
        <p>{today?.detail}</p>
      </div>

      <div className="row-links" style={{ paddingTop: 12 }}>
        <span className="label">Practicar por mi cuenta</span>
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
          <button
            key={m.id}
            className={`card ${m.color} link ${m.soon ? "soon" : ""}`}
            style={{ border: 0, textAlign: "left" }}
            disabled={m.soon || busy}
            onClick={() => void go(m.id, minutes)}
          >
            <span className="title">{m.title}</span>
            <span className="label">{m.detail}</span>
          </button>
        ))}
      </div>
      <button className="card ink link" style={{ textAlign: "left" }} disabled={busy} onClick={() => void go("free", minutes)}>
        <div className="row">
          <div>
            <span className="label">Plática libre</span>
            <p>Con 3 temas sugeridos de lo que te interesa.</p>
          </div>
          <span className="arrow">→</span>
        </div>
      </button>
      <Link to="/historial" className="card ink link">
        <div className="row">
          <span className="title">Historial</span>
          <span className="arrow">→</span>
        </div>
      </Link>
    </main>
  );
}
