import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ApiError, api, type Options, type UserProfile } from "../api/client";
import { Choice } from "../components/Choice";
import { MicGate } from "../components/MicGate";
import { Cta, Mascot, Steps, C } from "../components/ui";
import { t } from "../lib/i18n";
import { useMicPermission } from "../lib/micPermission";

// No level question: the comfort answers give a starting point (the lowest of them) and the
// diagnostic adjusts it.
const LEVEL_FROM_COMFORT: Record<string, string> = { freeze: "A2", slow: "B1", errors: "B1", polish: "B2" };
const startLevel = (comforts: string[]) => comforts.map((c) => LEVEL_FROM_COMFORT[c] ?? "B1").sort()[0] ?? "B1";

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
  const [goals, setGoals] = useState<string[]>(profile.goals ?? []);
  const [goalDetail, setGoalDetail] = useState(profile.goal_detail ?? "");
  const [comforts, setComforts] = useState<string[]>(profile.comforts ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const roleInput = useRef<HTMLInputElement>(null);
  const goalInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<Options>("/v1/onboarding/options").then(setOpts).catch(() => setError(t("No pude cargar las opciones.", "I couldn't load the options.")));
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
      .catch(() => setError(t("No se guardó. Intenta otra vez.", "It wasn't saved. Try again.")));
  }, [step, mic.state, nav, onDone]);

  if (step === 3) return <MicGate state={mic.state} onRequest={() => void mic.request()} />;
  if (!opts) return <main className="screen"><p className="lead">{error ?? t("Cargando…", "Loading…")}</p></main>;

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
      setError(e instanceof ApiError ? t(`No se guardó (${e.code}).`, `It wasn't saved (${e.code}).`) : t("No se guardó.", "It wasn't saved."));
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
          {hero(t("Sobre ti", "About you"), t("¿A qué te dedicas?", "What do you do?"), C.coral, C.bg, C.aqua, "oh")}
          <p className="lead">{t("Son ejemplos. Elige uno o escríbelo con tus palabras.", "These are examples. Pick one or write it in your own words.")}</p>
          <Choice
            options={[...opts.roles.map((r) => ({ id: r.id, label: r.label })), { id: "other", label: t("Otra cosa…", "Something else…") }]}
            value={roleChip}
            onChange={pickRole}
          />
          <label className="field">
            <span className="mono muted">{roleChip[0] === "other" ? t("Tu puesto", "Your job") : t("Con tus palabras (opcional)", "In your own words (optional)")}</span>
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
            {t("Seguir", "Next")}
          </Cta>
        </>
      )}
      {step === 1 && (
        <>
          {hero(t("Tu meta", "Your goal"), t("¿Para qué necesitas inglés?", "What do you need English for?"), C.periwinkle, C.white, C.aqua, "smile")}
          <p className="lead">{t("Elige todas las que quieras. Tus prácticas salen de aquí.", "Pick as many as you like. Your practice comes from this.")}</p>
          <Choice
            options={[...opts.goals, { id: "other", label: t("Otra cosa…", "Something else…") }]}
            value={goals}
            multi
            onChange={(v) => {
              setGoals(v);
              if (v.includes("other") && !goals.includes("other")) setTimeout(() => goalInput.current?.focus(), 0);
            }}
          />
          {goals.includes("other") && (
            <label className="field">
              <span className="mono muted">{t("Cuéntame", "Tell me")}</span>
              <input ref={goalInput} value={goalDetail} onChange={(e) => setGoalDetail(e.target.value)} placeholder="Run the daily standup with my US team" />
            </label>
          )}
          <span className="spacer" />
          <div className="cta-row">
            <Cta tone="dark" icon={null} onClick={() => setStep(0)}>
              {t("Atrás", "Back")}
            </Cta>
            <Cta
              disabled={busy || !goals.length || (goals.includes("other") && goalDetail.trim().length < 3)}
              onClick={() => void save({ goals, goal_detail: goals.includes("other") ? goalDetail.trim() : null }, 2)}
            >
              {t("Seguir", "Next")}
            </Cta>
          </div>
        </>
      )}
      {step === 2 && (
        <>
          {hero(t("Cómo se siente", "How it feels"), t("¿Cómo te sientes hablando inglés?", "How do you feel speaking English?"), C.mustard, C.bg, C.coral, "oh")}
          <p className="lead">{t("Elige todas las que te pasen. Con esto tu compañero sabe cuánta paciencia tenerte.", "Pick all that apply. This tells your partner how patient to be.")}</p>
          <Choice options={opts.comfort} value={comforts} onChange={setComforts} multi wide />
          <span className="spacer" />
          <div className="cta-row">
            <Cta tone="dark" icon={null} onClick={() => setStep(1)}>
              {t("Atrás", "Back")}
            </Cta>
            <Cta
              disabled={busy || !comforts.length}
              onClick={() => void save({ comforts, ...(profile.level_declared ? {} : { level_declared: startLevel(comforts) }) }, 3)}
            >
              {editing ? t("Guardar", "Save") : t("Seguir", "Next")}
            </Cta>
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </main>
  );
}
