import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError, api, type Options, type UserProfile } from "../api/client";
import { Choice } from "../components/Choice";
import { auth } from "../lib/auth";

/** Everything the app was told is visible and editable here. Changing the goal or the topics
 * changes the next sessions. */
export default function Profile({ profile, onChange }: { profile: UserProfile; onChange: (p: UserProfile) => void }) {
  const nav = useNavigate();
  const [opts, setOpts] = useState<Options | null>(null);
  const [draft, setDraft] = useState(profile);
  const [email, setEmail] = useState("");
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    api<Options>("/v1/onboarding/options").then(setOpts).catch(() => undefined);
    api<{ email: string }>("/v1/me").then((m) => setEmail(m.email)).catch(() => undefined);
  }, []);

  const dirty = JSON.stringify(draft) !== JSON.stringify(profile);
  const save = async () => {
    try {
      const p = await api<UserProfile>("/v1/profile", {
        method: "PATCH",
        json: {
          role: draft.role,
          goal: draft.goal,
          goal_detail: draft.goal === "other" ? draft.goal_detail : null,
          comfort: draft.comfort,
          level_declared: draft.level_declared,
          interests: draft.interests,
          daily_minutes: draft.daily_minutes,
        },
      });
      onChange(p);
      setDraft(p);
      setSaved("Guardado. Las siguientes sesiones ya lo toman en cuenta.");
    } catch (e) {
      setSaved(e instanceof ApiError ? `No se guardó (${e.code}).` : "No se guardó.");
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

  if (!opts) return <main className="screen"><p className="lead">Cargando…</p></main>;
  const set = (patch: Partial<UserProfile>) => {
    setSaved(null);
    setDraft({ ...draft, ...patch });
  };

  return (
    <main className="screen">
      <div className="topbar">
        <Link to="/" className="back">← Inicio</Link>
        <span className="label">{email}</span>
      </div>
      <h1>Perfil</h1>
      <div className="card coral">
        <label className="field">
          <span className="label">Trabajo</span>
          <input value={draft.role ?? ""} onChange={(e) => set({ role: e.target.value })} />
        </label>
        <span className="label">Para qué</span>
        <Choice
          options={[...opts.goals, { id: "other", label: "Otra cosa" }]}
          value={draft.goal ? [draft.goal] : []}
          onChange={(v) => set({ goal: v[0] })}
        />
        {draft.goal === "other" && (
          <label className="field">
            <span className="label">Cuéntame</span>
            <input value={draft.goal_detail ?? ""} onChange={(e) => set({ goal_detail: e.target.value })} />
          </label>
        )}
      </div>
      <div className="card mustard">
        <span className="label">Nivel que declaraste</span>
        <Choice
          options={opts.levels.map((l) => ({ id: l.id, label: `${l.id} · ${l.label}` }))}
          value={draft.level_declared ? [draft.level_declared] : []}
          onChange={(v) => set({ level_declared: v[0] })}
        />
        <span className="label">Cómo te sientes al hablar</span>
        <Choice options={opts.comfort} value={draft.comfort ? [draft.comfort] : []} onChange={(v) => set({ comfort: v[0] })} />
        <span className="label">Minutos al día</span>
        <Choice
          options={[10, 15, 20, 30, 45].map((m) => ({ id: String(m), label: `${m} min` }))}
          value={[String(draft.daily_minutes)]}
          onChange={(v) => set({ daily_minutes: Number(v[0]) })}
        />
      </div>
      <div className="card aqua">
        <span className="label">Your news topics</span>
        <Choice options={opts.interests} value={draft.interests} onChange={(v) => set({ interests: v })} multi />
      </div>
      {saved && <p className="lead">{saved}</p>}
      <button className="btn" disabled={!dirty || !draft.interests.length || (draft.role ?? "").trim().length < 2} onClick={() => void save()}>
        Guardar cambios
      </button>
      <Link to="/fase0" className="card ink link">
        <div className="row">
          <div>
            <span className="label">Fase 0</span>
            <div className="title">Laboratorio de voces</div>
          </div>
          <span className="arrow">→</span>
        </div>
      </Link>
      <button className="btn ghost" onClick={logout}>Salir</button>
      <button className="btn ghost" style={{ color: "var(--coral)" }} onClick={() => void remove()}>
        Borrar mi cuenta
      </button>
    </main>
  );
}
