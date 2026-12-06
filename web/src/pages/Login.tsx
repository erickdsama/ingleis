import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, api } from "../api/client";
import { Cta, Mascot, C } from "../components/ui";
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
      <span className="h-sm" style={{ letterSpacing: "0.04em" }}>Ingleis</span>
      <div className="card coral" style={{ borderRadius: 30, padding: 22, minHeight: 280, justifyContent: "space-between" }}>
        <span className="mono">Tu compañero de inglés</span>
        <span className="h-xl" style={{ fontSize: 56, maxWidth: 260, position: "relative", zIndex: 1 }}>Habla más inglés</span>
        <p style={{ fontSize: 15, maxWidth: 210, position: "relative", zIndex: 1 }}>Te deja hablar, te corrige sin cortarte y aprende de tus errores.</p>
        <span style={{ position: "absolute", right: -14, bottom: 16 }}>
          <Mascot color={C.aqua} size={140} rotate={-8} mood="smile" />
        </span>
      </div>
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <label className="field">
          <span className="mono muted">Correo</span>
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tu@correo.com" />
        </label>
        <label className="field">
          <span className="mono muted">Contraseña{mode === "signup" ? " · 8 o más" : ""}</span>
          <input
            type="password"
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            minLength={mode === "signup" ? 8 : undefined}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <Cta type="submit" disabled={busy}>
          {busy ? "Un momento…" : mode === "signup" ? "Crear cuenta" : "Entrar"}
        </Cta>
      </form>
      <span className="spacer" />
      <button className="mono muted" style={{ background: "none", border: 0, padding: 12, textTransform: "none", fontSize: 13 }} onClick={() => setMode(mode === "signup" ? "login" : "signup")}>
        {mode === "signup" ? "¿Ya tienes cuenta? Entra" : "¿Nueva por aquí? Crea una cuenta"}
      </button>
    </main>
  );
}
