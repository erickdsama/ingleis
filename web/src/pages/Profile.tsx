import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type Options, type Usage, type UserProfile } from "../api/client";
import { Choice } from "../components/Choice";
import { BottomNav, Mascot, Round, Tag, TopTitle, C } from "../components/ui";
import { auth } from "../lib/auth";
import { t } from "../lib/i18n";

const MINUTES = [10, 15, 20, 30, 45];

/** Everything the app was told is visible and editable here. Changing the goal or the topics
 * changes the next sessions. Bigger edits reuse the onboarding questions. */
export default function Profile({ profile, onChange }: { profile: UserProfile; onChange: (p: UserProfile) => void }) {
  const nav = useNavigate();
  const [opts, setOpts] = useState<Options | null>(null);
  const [email, setEmail] = useState("");
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Options>("/v1/onboarding/options").then(setOpts).catch(() => undefined);
    api<{ email: string }>("/v1/me").then((m) => setEmail(m.email)).catch(() => undefined);
    api<Usage>("/v1/usage").then(setUsage).catch(() => undefined);
  }, []);

  const patch = async (body: Partial<UserProfile>) => {
    setError(null);
    try {
      onChange(await api<UserProfile>("/v1/profile", { method: "PATCH", json: body }));
    } catch {
      setError(t("No se guardó. Intenta otra vez.", "It wasn't saved. Try again."));
    }
  };

  const logout = () => {
    auth.clear();
    nav("/login", { replace: true });
  };

  const remove = async () => {
    if (!confirm(t("¿Borrar tu cuenta y todo tu historial? No se puede deshacer.", "Delete your account and all your history? This can't be undone."))) return;
    await api("/v1/me", { method: "DELETE" });
    logout();
  };

  if (!opts) return <main className="screen" />;
  const labels = (ids: string[], options: { id: string; label: string }[]) =>
    ids.map((id) => (id === "other" ? profile.goal_detail : options.find((o) => o.id === id)?.label)).filter(Boolean).join(" · ") ||
    t("Sin elegir", "Not chosen");
  const goal = labels(profile.goals ?? [], opts.goals);
  const comfort = labels(profile.comforts ?? [], opts.comfort);
  const nextMinutes = MINUTES[(MINUTES.indexOf(profile.daily_minutes) + 1) % MINUTES.length];
  const english = profile.english_from.split(".")[0];
  const langHint =
    profile.ui_language_mode === "auto"
      ? profile.ui_language === "en"
        ? t(`Ya llegaste a ${english}: la app sigue en inglés.`, `You reached ${english}: the app stays in English.`)
        : t(
            `Se cambia sola a inglés cuando llegues a ${english}${profile.measured_level ? ` (vas en ${profile.measured_level})` : ""}.`,
            `Switches to English by itself when you reach ${english}${profile.measured_level ? ` (you're at ${profile.measured_level})` : ""}.`,
          )
      : t("Fija. Vuelve a «Según mi nivel» para que siga tu nivel.", "Fixed. Pick “By my level” to follow your level again.");

  return (
    <main className="screen">
      <TopTitle title={t("Tú", "You")} />
      <Link to="/onboarding?editar&paso=0" className="card coral" style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: 20 }}>
        <Mascot color={C.mustard} size={80} rotate={-6} mood="smile" />
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span className="mono">{t("Nivel", "Level")} {profile.measured_level ?? profile.level_declared ?? "?"}</span>
          <span className="h-md">{email.split("@")[0] || t("Tu perfil", "Your profile")}</span>
          <span style={{ fontSize: 14 }}>{profile.role}</span>
        </span>
      </Link>
      <Link to="/onboarding?editar&paso=1" className="card periwinkle" style={{ flexDirection: "row", alignItems: "center" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono">{(profile.goals?.length ?? 0) > 1 ? t("Tus metas · cámbialas", "Your goals · change any time") : t("Tu meta · cámbiala cuando quieras", "Your goal · change it any time")}</span>
          <span className="h-sm">{goal}</span>
        </span>
        <Round icon="arrow" />
      </Link>
      <div className="card surface">
        <span className="row between">
          <span className="mono muted">{t("Tus temas de noticias", "Your news topics")}</span>
          <Link to="/perfil/noticias" className="mono" style={{ color: C.aqua }}>{t("Fuentes →", "Sources →")}</Link>
        </span>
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
          <span className="mono">{t("Sesión diaria · toca", "Daily session · tap")}</span>
          <span className="h-md" style={{ fontSize: 34 }}>{profile.daily_minutes} min</span>
        </button>
        <Link to="/onboarding?editar&paso=2" className="card aqua tile">
          <span className="mono">{t("Cómo te sientes", "How you feel")}</span>
          <span className="h-sm">{comfort}</span>
        </Link>
      </div>
      <div className="grid2">
        <button className="card periwinkle tile" onClick={() => void patch({ sessions_per_week: profile.sessions_per_week >= 6 ? 3 : profile.sessions_per_week + 1 })}>
          <span className="mono">{t("Por semana · toca", "Per week · tap")}</span>
          <span className="h-md" style={{ fontSize: 34 }}>{profile.sessions_per_week} {t("sesiones", "sessions")}</span>
        </button>
        <Link to="/plan" className="card surface tile">
          <span className="mono" style={{ color: C.aqua }}>{t("Meta del mes", "Monthly goal")}</span>
          <span className="h-sm">{t("Tu plan →", "Your plan →")}</span>
        </Link>
      </div>
      <div className="card surface" style={{ gap: 10 }}>
        <span className="mono muted">{t("Idioma de la app", "App language")}</span>
        <Choice
          options={[
            { id: "auto", label: t("Según mi nivel", "By my level") },
            { id: "es", label: "Español" },
            { id: "en", label: "English" },
          ]}
          value={[profile.ui_language_mode]}
          onChange={(v) => v[0] !== profile.ui_language_mode && void patch({ ui_language_mode: v[0] as UserProfile["ui_language_mode"] })}
          small
        />
        <span style={{ fontSize: 13, color: C.muted }}>{langHint}</span>
      </div>
      {error && <p className="error">{error}</p>}
      {usage && (
        <Link to="/perfil/gastos" className="card surface" style={{ gap: 10 }}>
          <span className="row between">
            <span className="mono muted">{t("Gastos de este mes", "Spending this month")}</span>
            {usage.cheap ? <Tag dot={C.mustard}>{t("Modo ahorro", "Saving mode")}</Tag> : <Round icon="arrow" size={34} />}
          </span>
          <span className="row between" style={{ alignItems: "baseline" }}>
            <span className="h-md">${usage.month_usd.toFixed(2)}</span>
            {usage.budget_usd > 0 && <span className="mono muted">{t("de", "of")} ${usage.budget_usd.toFixed(0)}</span>}
          </span>
          {usage.budget_usd > 0 && (
            <span style={{ height: 8, borderRadius: 4, background: "#3a3a3a", overflow: "hidden" }}>
              <span style={{ display: "block", height: "100%", width: `${Math.min(100, (usage.month_usd / usage.budget_usd) * 100)}%`, background: usage.cheap ? C.mustard : C.aqua }} />
            </span>
          )}
          <span style={{ fontSize: 14, color: C.muted }}>{t("Por día, voz y correcciones, y quién paga →", "By day, voice and corrections, and who pays →")}</span>
        </Link>
      )}
      <div className="card surface" style={{ paddingTop: 4, paddingBottom: 4 }}>
        <div className="list-row"><span>{t("Correo", "Email")}</span><span className="mono muted" style={{ textTransform: "none" }}>{email}</span></div>
        <Link to="/perfil/llaves" className="list-row"><span>{t("Tus llaves de API", "Your API keys")}</span><span className="mono" style={{ color: C.aqua }}>{t("Ver →", "See →")}</span></Link>
        <Link to="/fase0" className="list-row"><span>{t("Laboratorio de voces", "Voice lab")}</span><span className="mono" style={{ color: C.mustard }}>{t("Fase 0 →", "Phase 0 →")}</span></Link>
        <button className="list-row" onClick={logout} style={{ width: "100%", background: "none", border: 0, borderBottom: `1px solid var(--line)` }}><span>{t("Salir", "Sign out")}</span><span className="mono muted">→</span></button>
        <button className="list-row" onClick={() => void remove()} style={{ width: "100%", background: "none", border: 0, color: C.coral }}><span>{t("Borrar mi cuenta", "Delete my account")}</span><span className="mono">×</span></button>
      </div>
      <BottomNav />
    </main>
  );
}
