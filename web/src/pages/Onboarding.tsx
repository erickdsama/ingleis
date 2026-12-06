import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ApiError, api, type Options, type UserProfile } from "../api/client";
import { Choice } from "../components/Choice";
import { MicGate } from "../components/MicGate";
import { Cta, Mascot, Steps, C } from "../components/ui";
import { useMicPermission } from "../lib/micPermission";

// No level question: the comfort answer gives a starting point and the diagnostic adjusts it.
const LEVEL_FROM_COMFORT: Record<string, string> = { freeze: "A2", slow: "B1", errors: "B1", polish: "B2" };

/** Three questions asked by the bubble, then the microphone. Every answer has "other": the chips
 * are examples, not the only professions or goals the app supports. With ?editar it edits the
 * profile and goes back to it. */
export default function Onboarding({ profile, onDone }: { profile: UserProfile; onDone: (p: UserProfile) => void }) {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const editing = params.has("editar");
  const mic = useMicPermission();
  const [opts, setOpts] = useState<Options | null>(null);
  const [step, setStep] = useState(Number(params.get("paso") ?? 0));
  const [roleChip, setRoleChip] = useState<string[]>([]);
  const [role, setRole] = useState(profile.role ?? "");
  const [goal, setGoal] = useState<string[]>(profile.goal ? [profile.goal] : []);
  const [goalDetail, setGoalDetail] = useState(profile.goal_detail ?? "");
  const [comfort, setComfort] = useState<string[]>(profile.comfort ? [profile.comfort] : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const roleInput = useRef<HTMLInputElement>(null);
  const goalInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<Options>("/v1/onboarding/options").then(setOpts).catch(() => setError("No pude cargar las opciones."));
  }, []);

  useEffect(() => {
    if (!opts || roleChip.length || !profile.role) return;
    const match = opts.roles.find((r) => r.role === profile.role);
    setRoleChip([match ? match.id : "other"]);
  }, [opts, profile.role, roleChip.length]);

  // Last step: once the microphone is allowed, mark onboarding done and go home.
  useEffect(() => {
    if (step !== 3 || mic.state !== "granted") return;
    api<UserProfile>("/v1/profile", { method: "PATCH", json: { finish_onboarding: true } })
      .then((p) => {
        onDone(p);
        nav("/", { replace: true });
      })
      .catch(() => setError("No se guardó. Intenta otra vez."));
  }, [step, mic.state, nav, onDone]);

  if (step === 3) return <MicGate state={mic.state} onRequest={() => void mic.request()} />;
  if (!opts) return <main className="screen"><p className="lead">{error ?? "Cargando…"}</p></main>;

  const pickRole = (ids: string[]) => {
    setRoleChip(ids);
    const r = opts.roles.find((x) => x.id === ids[0]);
    if (r?.role) setRole(r.role);
    if (ids[0] === "other") {
      setRole("");
      setTimeout(() => roleInput.current?.focus(), 0);
    }
  };

  const save = async (body: Record<string, unknown>, next: number) => {
    setError(null);
    setBusy(true);
    try {
      const p = await api<UserProfile>("/v1/profile", { method: "PATCH", json: body });
      onDone(p);
      if (editing && next > 2) nav("/perfil", { replace: true });
      else setStep(next);
    } catch (e) {
      setError(e instanceof ApiError ? `No se guardó (${e.code}).` : "No se guardó.");
    } finally {
      setBusy(false);
    }
  };

  const roleChoice = opts.roles.find((r) => r.id === roleChip[0]);
  const hero = (label: string, title: string, color: string, ink: string, mascot: string, mood: "oh" | "smile" | "wow") => (
    <div className="card hero" style={{ background: color, color: ink }}>
      <span className="hero-text">
        <span className="mono">{label}</span>
        <h1 className="h-lg">{title}</h1>
      </span>
      <Mascot color={mascot} size={92} rotate={-10} mood={mood} />
    </div>
  );

  return (
    <main className="screen">
      <Steps step={step + 1} total={3} />
      {step === 0 && (
        <>
          {hero("Sobre ti", "¿A qué te dedicas?", C.coral, C.bg, C.aqua, "oh")}
          <p className="lead">Son ejemplos. Elige uno o escríbelo con tus palabras.</p>
          <Choice
            options={[...opts.roles.map((r) => ({ id: r.id, label: r.label })), { id: "other", label: "Otra cosa…" }]}
            value={roleChip}
            onChange={pickRole}
          />
          <label className="field">
            <span className="mono muted">{roleChip[0] === "other" ? "Tu puesto" : "Con tus palabras (opcional)"}</span>
            <input
              ref={roleInput}
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="backend developer, ER nurse, chef…"
            />
          </label>
          <span className="spacer" />
          <Cta
            disabled={busy || role.trim().length < 2}
            onClick={() =>
              void save(
                {
                  role: role.trim(),
                  // News topics start from the profession; editable in the profile.
                  ...(profile.interests.length === 0 && roleChoice?.interests ? { interests: roleChoice.interests } : {}),
                },
                1,
              )
            }
          >
            Seguir
          </Cta>
        </>
      )}
      {step === 1 && (
        <>
          {hero("Tu meta", "¿Para qué necesitas inglés?", C.periwinkle, C.white, C.aqua, "smile")}
          <p className="lead">Tus prácticas salen de aquí. Lo cambias cuando quieras.</p>
          <Choice
            options={[...opts.goals, { id: "other", label: "Otra cosa…" }]}
            value={goal}
            onChange={(v) => {
              setGoal(v);
              if (v[0] === "other") setTimeout(() => goalInput.current?.focus(), 0);
            }}
          />
          {goal[0] === "other" && (
            <label className="field">
              <span className="mono muted">Cuéntame</span>
              <input ref={goalInput} value={goalDetail} onChange={(e) => setGoalDetail(e.target.value)} placeholder="Run the daily standup with my US team" />
            </label>
          )}
          <span className="spacer" />
          <div className="cta-row">
            <Cta tone="dark" icon={null} onClick={() => setStep(0)}>
              Atrás
            </Cta>
            <Cta
              disabled={busy || !goal.length || (goal[0] === "other" && goalDetail.trim().length < 3)}
              onClick={() => void save({ goal: goal[0], goal_detail: goal[0] === "other" ? goalDetail.trim() : null }, 2)}
            >
              Seguir
            </Cta>
          </div>
        </>
      )}
      {step === 2 && (
        <>
          {hero("Cómo se siente", "¿Cómo te sientes hablando inglés?", C.mustard, C.bg, C.coral, "oh")}
          <p className="lead">No hay respuesta mala. Con esto tu compañero sabe cuánta paciencia tenerte.</p>
          <Choice options={opts.comfort} value={comfort} onChange={setComfort} wide />
          <span className="spacer" />
          <div className="cta-row">
            <Cta tone="dark" icon={null} onClick={() => setStep(1)}>
              Atrás
            </Cta>
            <Cta
              disabled={busy || !comfort.length}
              onClick={() =>
                void save(
                  { comfort: comfort[0], ...(profile.level_declared ? {} : { level_declared: LEVEL_FROM_COMFORT[comfort[0]] }) },
                  3,
                )
              }
            >
              {editing ? "Guardar" : "Seguir"}
            </Cta>
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </main>
  );
}
