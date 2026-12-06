import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, api, type Options, type UserProfile } from "../api/client";
import { Choice } from "../components/Choice";
import { MicGate } from "../components/MicGate";
import { useMicPermission } from "../lib/micPermission";

/** Three questions, then topics and the microphone. Every answer has "other": the chips are
 * examples, not the only professions or goals the app supports. */
export default function Onboarding({ profile, onDone }: { profile: UserProfile; onDone: (p: UserProfile) => void }) {
  const nav = useNavigate();
  const mic = useMicPermission();
  const [opts, setOpts] = useState<Options | null>(null);
  const [step, setStep] = useState(0);
  const [roleChip, setRoleChip] = useState<string[]>([]);
  const [role, setRole] = useState(profile.role ?? "");
  const [goal, setGoal] = useState<string[]>(profile.goal ? [profile.goal] : []);
  const [goalDetail, setGoalDetail] = useState(profile.goal_detail ?? "");
  const [comfort, setComfort] = useState<string[]>(profile.comfort ? [profile.comfort] : []);
  const [level, setLevel] = useState<string[]>(profile.level_declared ? [profile.level_declared] : []);
  const [interests, setInterests] = useState<string[]>(profile.interests);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Options>("/v1/onboarding/options").then(setOpts).catch(() => setError("No pude cargar las opciones."));
  }, []);

  // Last step: once the microphone is allowed, mark onboarding done and go home.
  useEffect(() => {
    if (step !== 4 || mic.state !== "granted") return;
    api<UserProfile>("/v1/profile", { method: "PATCH", json: { finish_onboarding: true } })
      .then((p) => {
        onDone(p);
        nav("/", { replace: true });
      })
      .catch(() => setError("No se guardó. Intenta otra vez."));
  }, [step, mic.state, nav, onDone]);

  if (!opts) return <main className="screen"><p className="lead">{error ?? "Cargando…"}</p></main>;

  const pickRole = (ids: string[]) => {
    setRoleChip(ids);
    const r = opts.roles.find((x) => x.id === ids[0]);
    if (r?.role) setRole(r.role);
    // Suggest news topics from the profession; the learner can change them in the next steps.
    if (r?.interests && interests.length === 0) setInterests(r.interests);
  };

  const save = async (body: Record<string, unknown>, next: number) => {
    setError(null);
    try {
      const p = await api<UserProfile>("/v1/profile", { method: "PATCH", json: body });
      onDone(p);
      setStep(next);
    } catch (e) {
      setError(e instanceof ApiError ? `No se guardó (${e.code}).` : "No se guardó.");
    }
  };

  const STEPS = 5;
  const progress = (
    <div className="steps">
      {Array.from({ length: STEPS }, (_, i) => (
        <span key={i} className={i <= step ? "done" : ""} />
      ))}
    </div>
  );
  const back = step > 0 && (
    <button className="btn ghost" onClick={() => setStep(step - 1)}>
      Atrás
    </button>
  );

  if (step === 4 && mic.state !== "granted") return <MicGate state={mic.state} onRequest={() => void mic.request()} />;
  if (step === 4) return <main className="screen"><p className="lead">{error ?? "Listo…"}</p></main>;

  return (
    <main className="screen">
      <div className="topbar">
        <span className="brand">Ingleis</span>
        <span className="label">{step + 1} de {STEPS}</span>
      </div>
      {progress}
      {step === 0 && (
        <>
          <h1>¿A qué te dedicas?</h1>
          <p className="lead">Las prácticas salen de tu trabajo. Escríbelo en inglés si puedes; si no, en español.</p>
          <div className="card coral">
            <Choice options={opts.roles} value={roleChip} onChange={pickRole} />
            <label className="field">
              <span className="label">Tu puesto, con tus palabras</span>
              <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="backend developer, ER nurse, chef…" />
            </label>
          </div>
          <button className="btn" disabled={role.trim().length < 2} onClick={() => void save({ role: role.trim() }, 1)}>
            Seguir
          </button>
        </>
      )}
      {step === 1 && (
        <>
          <h1>¿Para qué lo necesitas?</h1>
          <p className="lead">Lo que elijas cambia los escenarios. Lo puedes cambiar cuando quieras.</p>
          <div className="card lavender">
            <Choice options={[...opts.goals, { id: "other", label: "Otra cosa" }]} value={goal} onChange={setGoal} wide />
            {goal[0] === "other" && (
              <label className="field">
                <span className="label">Cuéntame</span>
                <input value={goalDetail} onChange={(e) => setGoalDetail(e.target.value)} placeholder="negotiate with suppliers…" />
              </label>
            )}
          </div>
          <button
            className="btn"
            disabled={!goal.length || (goal[0] === "other" && goalDetail.trim().length < 3)}
            onClick={() => void save({ goal: goal[0], goal_detail: goal[0] === "other" ? goalDetail.trim() : null }, 2)}
          >
            Seguir
          </button>
          {back}
        </>
      )}
      {step === 2 && (
        <>
          <h1>¿Cómo te sientes al hablar?</h1>
          <div className="card aqua">
            <Choice options={opts.comfort} value={comfort} onChange={setComfort} wide />
          </div>
          <div className="card mustard">
            <span className="label">Tu nivel, a ojo</span>
            <Choice options={opts.levels.map((l) => ({ ...l, label: `${l.id} · ${l.label}` }))} value={level} onChange={setLevel} wide />
            <p className="hint">Es solo el punto de partida: la plática de diagnóstico lo ajusta.</p>
          </div>
          <button
            className="btn"
            disabled={!comfort.length || !level.length}
            onClick={() => void save({ comfort: comfort[0], level_declared: level[0] }, 3)}
          >
            Seguir
          </button>
          {back}
        </>
      )}
      {step === 3 && (
        <>
          <h1>¿De qué te gusta hablar?</h1>
          <p className="lead">Con esto eliges las noticias y los temas sugeridos. Elige los que quieras.</p>
          <div className="card coral">
            <Choice options={opts.interests} value={interests} onChange={setInterests} multi />
          </div>
          <button className="btn" disabled={!interests.length} onClick={() => void save({ interests }, 4)}>
            Seguir
          </button>
          {back}
        </>
      )}
      {error && <p className="error">{error}</p>}
    </main>
  );
}
