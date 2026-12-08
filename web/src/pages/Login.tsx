import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, api } from "../api/client";
import { Cta, Mascot, TopTitle, C } from "../components/ui";
import { auth } from "../lib/auth";
import { t } from "../lib/i18n";

const errors = (): Record<string, string> => ({
  bad_credentials: t("Correo o contraseña incorrectos.", "Wrong email or password."),
  email_taken: t("Ya hay una cuenta con ese correo. Entra con ella.", "There is already an account with that email. Sign in with it."),
  signups_closed: t("Este servidor no acepta cuentas nuevas.", "This server doesn't take new accounts."),
  http_422: t("Revisa el correo; la contraseña necesita al menos 8 caracteres.", "Check the email; the password needs at least 8 characters."),
  network: t("No pude hablar con el servidor.", "I couldn't reach the server."),
});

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
      setError(errors()[code] ?? t(`Algo falló (${code}).`, `Something failed (${code}).`));
      setBusy(false);
    }
  };

  return (
    <main className="screen">
      <TopTitle title="Ingleis" />
      <div className="card coral big" style={{ minHeight: 280, justifyContent: "space-between" }}>
        <span className="mono">{t("Tu compañero de inglés", "Your English partner")}</span>
        <span className="h-xl" style={{ fontSize: 56, maxWidth: 260, position: "relative", zIndex: 1 }}>{t("Habla más inglés", "Speak more English")}</span>
        <p style={{ fontSize: 15, maxWidth: 210, position: "relative", zIndex: 1 }}>{t("Te deja hablar, te corrige sin cortarte y aprende de tus errores.", "It lets you talk, corrects you without cutting you off and learns from your mistakes.")}</p>
        <span style={{ position: "absolute", right: -14, bottom: 16 }}>
          <Mascot color={C.aqua} size={140} rotate={-8} mood="smile" />
        </span>
      </div>
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <label className="field">
          <span className="mono muted">{t("Correo", "Email")}</span>
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t("tu@correo.com", "you@email.com")} />
        </label>
        <label className="field">
          <span className="mono muted">{t("Contraseña", "Password")}{mode === "signup" ? t(" · 8 o más", " · 8 or more") : ""}</span>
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
          {busy ? t("Un momento…", "One moment…") : mode === "signup" ? t("Crear cuenta", "Create account") : t("Entrar", "Sign in")}
        </Cta>
      </form>
      <span className="spacer" />
      <button className="mono muted" style={{ background: "none", border: 0, padding: 12, textTransform: "none", fontSize: 13 }} onClick={() => setMode(mode === "signup" ? "login" : "signup")}>
        {mode === "signup" ? t("¿Ya tienes cuenta? Entra", "Have an account? Sign in") : t("¿Nueva por aquí? Crea una cuenta", "New here? Create an account")}
      </button>
    </main>
  );
}
