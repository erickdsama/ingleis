import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, api } from "../api/client";
import { auth } from "../lib/auth";

const ERRORS: Record<string, string> = {
  bad_credentials: "Correo o contraseña incorrectos.",
  email_taken: "Ya hay una cuenta con ese correo. Entra con ella.",
  signups_closed: "Este servidor no acepta cuentas nuevas.",
  http_422: "Revisa el correo; la contraseña necesita al menos 8 caracteres.",
  network: "No pude hablar con el servidor.",
};

export default function Login() {
  const nav = useNavigate();
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ access_token: string }>(`/v1/auth/${mode}`, { method: "POST", json: { email, password } });
      auth.set(r.access_token);
      nav("/", { replace: true });
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "network";
      setError(ERRORS[code] ?? `Algo falló (${code}).`);
      setBusy(false);
    }
  };

  return (
    <main className="screen">
      <div className="topbar">
        <span className="brand">Ingleis</span>
      </div>
      <h1>
        Habla
        <br />
        más inglés
      </h1>
      <p className="lead">Un compañero de voz que te deja hablar, te corrige sin cortarte y aprende de tus errores.</p>
      <form className="card coral" onSubmit={submit}>
        <span className="label">{mode === "signup" ? "Crea tu cuenta" : "Entra"}</span>
        <label className="field">
          <span className="label">Correo</span>
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Contraseña</span>
          <input
            type="password"
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            minLength={mode === "signup" ? 8 : undefined}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <p style={{ fontWeight: 600 }}>{error}</p>}
        <button className="btn light" disabled={busy}>
          {busy ? "Un momento…" : mode === "signup" ? "Crear cuenta" : "Entrar"}
        </button>
      </form>
      <button className="btn ghost" onClick={() => setMode(mode === "signup" ? "login" : "signup")}>
        {mode === "signup" ? "Ya tengo cuenta" : "Crear una cuenta nueva"}
      </button>
    </main>
  );
}
