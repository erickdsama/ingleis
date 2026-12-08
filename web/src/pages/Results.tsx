import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, api } from "../api/client";

interface Row {
  provider: string;
  runs: number;
  minutes: number;
  median_response_ms: number | null;
  cut_ins_per_10min: number | null;
  felt_cut_ins_per_10min: number | null;
  user_talk_share: number | null;
  naturalness: number;
  accent: number;
  patience: number;
  would_use: number;
}

interface Check {
  at: string;
  standalone: boolean;
  verdict: string;
  seconds: number;
  device: string;
}

const NAMES: Record<string, string> = {
  gpt_live: "GPT-Live",
  realtime_mini: "Realtime mini",
  gemini_live: "Gemini Live",
  local: "Local (gratis)",
  fake: "Voz falsa",
};

export default function Results() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [checks, setChecks] = useState<Check[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ summary: Row[] }>("/v1/lab/runs")
      .then((r) => setRows(r.summary))
      .catch((e) => setError(e instanceof ApiError ? e.code : "network"));
    api<{ checks: Check[] }>("/v1/lab/mic-checks")
      .then((r) => setChecks(r.checks))
      .catch(() => undefined);
  }, []);

  return (
    <main className="screen">
      <div className="topbar">
        <Link to="/fase0" className="back">← Laboratorio</Link>
        <span className="label">Resultados</span>
      </div>
      <h1>Quién ganó</h1>
      {error && <p className="error">No pude leer los resultados ({error}).</p>}
      {rows && rows.length === 0 && <p className="lead">Todavía no hay voces calificadas.</p>}
      {rows?.map((r, i) => (
        <div key={r.provider} className={`card ${["coral", "aqua", "lavender", "mustard"][i % 4]}`}>
          <span className="label">{r.runs} prueba{r.runs === 1 ? "" : "s"} · {r.minutes} min</span>
          <span className="title">{NAMES[r.provider] ?? r.provider}</span>
          <table>
            <tbody>
              <tr><td>Naturalidad</td><td>{r.naturalness} / 5</td></tr>
              <tr><td>Acento americano</td><td>{r.accent} / 5</td></tr>
              <tr><td>Te deja pensar</td><td>{r.patience} / 5</td></tr>
              <tr><td>La usarías diario</td><td>{r.would_use} de {r.runs}</td></tr>
              <tr><td>Respuesta típica</td><td>{r.median_response_ms !== null ? `${(r.median_response_ms / 1000).toFixed(1)} s` : "—"}</td></tr>
              <tr><td>Entró en tus pausas (cada 10 min)</td><td>{r.cut_ins_per_10min ?? "—"}</td></tr>
              <tr><td>«Me cortó» (cada 10 min)</td><td>{r.felt_cut_ins_per_10min ?? "—"}</td></tr>
              <tr><td>Hablaste</td><td>{r.user_talk_share !== null ? `${Math.round(r.user_talk_share * 100)}%` : "—"}</td></tr>
            </tbody>
          </table>
        </div>
      ))}
      <div className="card ink">
        <span className="label">Micrófono con pantalla bloqueada</span>
        {checks.length === 0 ? (
          <p className="hint">Sin pruebas todavía.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Cuándo</th><th>Dónde</th><th>Resultado</th></tr>
            </thead>
            <tbody>
              {checks.slice().reverse().map((c, i) => (
                <tr key={i}>
                  <td>{new Date(c.at).toLocaleString()}</td>
                  <td>{c.standalone ? "App" : "Navegador"} · {/iPhone|iPad/.test(c.device) ? "iOS" : /Android/.test(c.device) ? "Android" : "Otro"}</td>
                  <td>{c.verdict}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </main>
  );
}
