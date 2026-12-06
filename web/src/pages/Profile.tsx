import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type Options, type UserProfile } from "../api/client";
import { Choice } from "../components/Choice";
import { BottomNav, Mascot, Round, TopTitle, C } from "../components/ui";
import { auth } from "../lib/auth";

const MINUTES = [10, 15, 20, 30, 45];

/** Everything the app was told is visible and editable here. Changing the goal or the topics
 * changes the next sessions. Bigger edits reuse the onboarding questions. */
export default function Profile({ profile, onChange }: { profile: UserProfile; onChange: (p: UserProfile) => void }) {
  const nav = useNavigate();
  const [opts, setOpts] = useState<Options | null>(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Options>("/v1/onboarding/options").then(setOpts).catch(() => undefined);
    api<{ email: string }>("/v1/me").then((m) => setEmail(m.email)).catch(() => undefined);
  }, []);

  const patch = async (body: Partial<UserProfile>) => {
    setError(null);
    try {
      onChange(await api<UserProfile>("/v1/profile", { method: "PATCH", json: body }));
    } catch {
      setError("No se guardó. Intenta otra vez.");
    }
  };

  const logout = () => {
    auth.clear();
    nav("/login", { replace: true });
  };

  const remove = async () => {
    if (!confirm("¿Borrar tu cuenta y todo tu historial? No se puede deshacer.")) return;
    await api("/v1/me", { method: "DELETE" });
    logout();
  };

  if (!opts) return <main className="screen" />;
  const goal =
    profile.goal === "other" ? profile.goal_detail : opts.goals.find((g) => g.id === profile.goal)?.label ?? "Sin elegir";
  const comfort = opts.comfort.find((c) => c.id === profile.comfort)?.label ?? "Sin elegir";
  const nextMinutes = MINUTES[(MINUTES.indexOf(profile.daily_minutes) + 1) % MINUTES.length];

  return (
    <main className="screen">
      <TopTitle title="Tú" />
      <Link to="/onboarding?editar&paso=0" className="card coral" style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: 20 }}>
        <Mascot color={C.mustard} size={80} rotate={-6} mood="smile" />
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span className="mono">Nivel {profile.level_declared ?? "?"}</span>
          <span className="h-md">{email.split("@")[0] || "Tu perfil"}</span>
          <span style={{ fontSize: 14 }}>{profile.role}</span>
        </span>
      </Link>
      <Link to="/onboarding?editar&paso=1" className="card periwinkle" style={{ flexDirection: "row", alignItems: "center" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono">Tu meta · cámbiala cuando quieras</span>
          <span className="h-sm">{goal}</span>
        </span>
        <Round icon="arrow" />
      </Link>
      <div className="card surface">
        <span className="mono muted">Tus temas de noticias</span>
        <Choice
          options={opts.interests}
          value={profile.interests}
          onChange={(v) => v.length && void patch({ interests: v })}
          multi
          small
        />
      </div>
      <div className="grid2">
        <button className="card mustard tile" onClick={() => void patch({ daily_minutes: nextMinutes })}>
          <span className="mono">Sesión diaria · toca</span>
          <span className="h-md" style={{ fontSize: 34 }}>{profile.daily_minutes} min</span>
        </button>
        <Link to="/onboarding?editar&paso=2" className="card aqua tile">
          <span className="mono">Cómo te sientes</span>
          <span className="h-sm">{comfort}</span>
        </Link>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="card surface" style={{ paddingTop: 4, paddingBottom: 4 }}>
        <div className="list-row"><span>Correo</span><span className="mono muted" style={{ textTransform: "none" }}>{email}</span></div>
        <Link to="/fase0" className="list-row"><span>Laboratorio de voces</span><span className="mono" style={{ color: C.mustard }}>Fase 0 →</span></Link>
        <button className="list-row" onClick={logout} style={{ width: "100%", background: "none", border: 0, borderBottom: `1px solid var(--line)` }}><span>Salir</span><span className="mono muted">→</span></button>
        <button className="list-row" onClick={() => void remove()} style={{ width: "100%", background: "none", border: 0, color: C.coral }}><span>Borrar mi cuenta</span><span className="mono">×</span></button>
      </div>
      <BottomNav />
    </main>
  );
}
