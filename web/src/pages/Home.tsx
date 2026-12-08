import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type NewsItem, type PracticeSession, type Setup, type StudyPlan, type Today, type UserProfile } from "../api/client";
import { WeekCard } from "../components/plan";
import { MicGate } from "../components/MicGate";
import { BottomNav, Icon, Mascot, Round, Tag, C } from "../components/ui";
import { t } from "../lib/i18n";
import { useMicPermission } from "../lib/micPermission";

const modeLabel = (mode: string): string | undefined =>
  ({
    diagnostic: t("Para empezar", "To start"),
    situation: t("Situación de trabajo", "Work situation"),
    structures: t("Tu punto débil", "Your weak spot"),
    story: t("Historia 4/3/2", "4/3/2 story"),
    free: t("Plática libre", "Free talk"),
    news: t("Noticias", "News"),
    check: t("Cierre de semana", "Week wrap-up"),
  })[mode];

const NOTICE_KEY = "ingleis.englishNotice";

function dayKey(d: Date) {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** Days in a row with practice, counting today or yesterday as the latest. */
function streak(sessions: PracticeSession[]) {
  const days = new Set(sessions.filter((s) => s.active_ms > 0).map((s) => dayKey(new Date(s.started_at ?? s.created_at))));
  const d = new Date();
  if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days.has(dayKey(d))) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  const week = Array.from({ length: 7 }, (_, i) => {
    const x = new Date();
    x.setDate(x.getDate() - 6 + i);
    return days.has(dayKey(x));
  });
  return { n, week };
}

export default function Home({ profile }: { profile: UserProfile }) {
  const mic = useMicPermission();
  const [today, setToday] = useState<Today | null>(null);
  const [headline, setHeadline] = useState<NewsItem | null>(null);
  const [sessions, setSessions] = useState<PracticeSession[]>([]);
  const [plan, setPlan] = useState<StudyPlan | null>(null);
  const [busy, setBusy] = useState(false);
  // Shown once, the first time the level switched the interface to English.
  const [notice, setNotice] = useState(
    profile.ui_language === "en" && profile.ui_language_mode === "auto" && !localStorage.getItem(NOTICE_KEY),
  );
  const [setup, setSetup] = useState<Setup | null>(null);
  const nav = useNavigate();

  useEffect(() => {
    // The plan reads the week /v1/today may open, so it goes second.
    api<Today>("/v1/today")
      .then((td) => {
        setToday(td);
        return api<StudyPlan>("/v1/plan").then(setPlan);
      })
      .catch(() => undefined);
    api<NewsItem[]>("/v1/news").then((n) => setHeadline(n[0] ?? null)).catch(() => undefined);
    api<PracticeSession[]>("/v1/sessions").then(setSessions).catch(() => undefined);
    api<Setup>("/v1/setup").then(setSetup).catch(() => undefined);
  }, []);

  if (mic.state !== "granted") return <MicGate state={mic.state} onRequest={() => void mic.request()} />;

  const go = async () => {
    if (!today) return;
    setBusy(true);
    try {
      const s = await api<PracticeSession>("/v1/sessions", {
        method: "POST",
        json: { mode: today.mode, planned_minutes: today.minutes, plan: today.plan ?? {} },
      });
      nav(`/sesion/${s.id}`);
    } catch {
      setBusy(false);
    }
  };

  const st = streak(sessions);
  const paused = sessions.find((s) => s.status === "paused");

  return (
    <main className="screen">
      <div className="row">
        <Link to="/perfil" aria-label={t("Tu perfil", "Your profile")} style={{ width: 44, height: 44, borderRadius: 22, background: C.mustard, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Mascot color={C.mustard} size={38} />
        </Link>
        <span className="grow" style={{ fontSize: 16 }}>{t("¡Hola!", "Hi!")}</span>
        {(profile.measured_level ?? profile.level_declared) && <Tag dot={C.aqua}>{t("Nivel", "Level")} {profile.measured_level ?? profile.level_declared}</Tag>}
      </div>

      {notice && (
        <div className="card aqua" style={{ gap: 8 }}>
          <span className="mono">Level {profile.measured_level ?? profile.english_from}</span>
          <span className="h-sm" style={{ fontSize: 22 }}>The app is in English now</span>
          <span style={{ fontSize: 14 }}>Your level went up, so menus and tips switch to English too. More reading, more practice.</span>
          <span className="row between" style={{ marginTop: 4 }}>
            <Link to="/perfil" className="mono" style={{ color: C.bg, textDecoration: "underline" }}>Prefer Spanish?</Link>
            <button
              className="mono"
              style={{ background: C.bg, color: C.aqua, border: 0, borderRadius: 16, padding: "8px 14px" }}
              onClick={() => {
                localStorage.setItem(NOTICE_KEY, "1");
                setNotice(false);
              }}
            >
              Got it
            </button>
          </span>
        </div>
      )}
      {setup && !setup.voice_ready && (
        <Link to="/perfil/llaves" className="card mustard" style={{ flexDirection: "row", alignItems: "center" }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span className="mono">{t("Antes de hablar", "Before you talk")}</span>
            <span className="h-sm">{t("Pon tus llaves de API", "Add your API keys")}</span>
            <span style={{ fontSize: 14 }}>{t("Cada quien paga lo suyo. Toma 2 minutos.", "Everyone pays their own. It takes 2 minutes.")}</span>
          </span>
          <Round icon="arrow" tone="dark" />
        </Link>
      )}

      {paused ? (
        <Link to={`/sesion/${paused.id}`} className="card surface" style={{ flexDirection: "row", alignItems: "center" }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span className="mono" style={{ color: C.coral }}>{t("En pausa", "Paused")} · {Math.round(paused.active_ms / 60000)} {t("de", "of")} {paused.planned_minutes} min</span>
            <span className="h-sm">{String(paused.plan.title ?? t("Tu sesión", "Your session"))}</span>
          </span>
          <Round icon="play" />
        </Link>
      ) : null}

      <button className="card coral big" onClick={() => void go()} disabled={!today || busy} style={{ minHeight: 280, padding: "18px 18px 16px 20px" }}>
        <span className="row between" style={{ alignItems: "flex-start", width: "100%" }}>
          <span className="mono">{today ? `${modeLabel(today.mode) ?? t("Sesión de hoy", "Today's session")} · ${today.minutes} min` : t("Sesión de hoy", "Today's session")}</span>
          <Round icon="arrow" size={40} />
        </span>
        <span className="h-xl clamp3" style={{ fontSize: (today?.title.length ?? 0) > 28 ? 32 : 42, maxWidth: 235, position: "relative", zIndex: 1 }}>{today?.title ?? " "}</span>
        <span style={{ fontSize: 14, lineHeight: 1.4, maxWidth: 200, position: "relative", zIndex: 1 }}>{today?.detail}</span>
        <span style={{ position: "absolute", right: -10, bottom: 70 }}>
          <Mascot color={C.aqua} size={120} rotate={-8} mood="wow" />
        </span>
        <span className="cta dark" style={{ marginTop: "auto", height: 56, background: C.bg, fontSize: 21, padding: "0 6px 0 20px", position: "relative" }}>
          <span>{busy ? t("Preparando…", "Getting ready…") : `${t("Empezar", "Start")} · ${today?.minutes ?? 15} min`}</span>
          <span className="cta-icon" style={{ width: 44, height: 44, background: C.coral, color: C.bg }}>
            <Icon name="mic" size={22} />
          </span>
        </span>
      </button>

      {plan && <WeekCard plan={plan} />}

      <Link to="/practicar/shadowing" className="card surface" style={{ flexDirection: "row", alignItems: "center" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono" style={{ color: C.aqua }}>{t("Calentamiento · 3 min", "Warm-up · 3 min")}</span>
          <span className="h-sm">{t("Shadowing: oye y repite", "Shadowing: listen and repeat")}</span>
        </span>
        {plan?.warmup?.due_words ? (
          <Tag dot={C.coral}>{plan.warmup.due_words} {plan.warmup.due_words === 1 ? t("palabra", "word") : t("palabras", "words")}</Tag>
        ) : plan?.warmup?.today ? (
          <Tag dot={C.aqua}>{t("Hecho hoy", "Done today")}</Tag>
        ) : (
          <Tag dot={C.aqua}>{t("5 frases", "5 phrases")}</Tag>
        )}
      </Link>

      <div className="grid2">
        <Link to="/repaso" className="card mustard tile">
          <span className="row between" style={{ alignItems: "flex-start" }}>
            <span className="big-num">{today?.reviews ?? 0}</span>
            <Round icon="arrow" size={34} tone="dark" />
          </span>
          <span className="h-sm" style={{ fontSize: 20, lineHeight: 1 }}>
            {t("Por", "To")}
            <br />
            {t("repasar", "review")}
          </span>
        </Link>
        <Link to="/historial" className="card aqua tile">
          <span style={{ display: "flex", gap: 5 }}>
            {st.week.map((on, i) => (
              <span key={i} style={{ width: 16, height: 16, borderRadius: 8, border: `2px solid ${C.bg}`, background: on ? C.bg : "transparent" }} />
            ))}
          </span>
          <span className="h-sm" style={{ fontSize: 20, lineHeight: 1 }}>
            <span style={{ fontSize: 40 }}>{st.n}</span> {st.n === 1 ? t("día", "day") : t("días", "days")}
            <br />
            {t("seguidos", "in a row")}
          </span>
        </Link>
      </div>

      {headline && (
        <Link to={`/practicar?modo=news&noticia=${headline.id}`} className="card periwinkle" style={{ flexDirection: "row", alignItems: "center" }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span className="mono">{t("Noticias del día", "News of the day")} · {headline.domain}</span>
            <span className="h-sm clamp2" style={{ fontSize: 22 }}>{headline.title}</span>
          </span>
          <Round icon="arrow" tone="white" size={40} />
        </Link>
      )}

      <Link to="/practicar" className="card surface" style={{ flexDirection: "row", alignItems: "center" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono muted">{t("Por tu cuenta · 15 a 45 min", "On your own · 15 to 45 min")}</span>
          <span className="h-sm">{t("Elegir otra práctica", "Pick another practice")}</span>
        </span>
        <Tag dot={C.coral}>{t("6 modos", "6 modes")}</Tag>
      </Link>

      <Link to="/tips" className="card surface" style={{ flexDirection: "row", alignItems: "center" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono muted">{t("Gramática rápida · 1 min", "Quick grammar · 1 min")}</span>
          <span className="h-sm">{t("Reglas sin tablas", "Rules without tables")}</span>
        </span>
        <Tag dot={C.mustard}>{t("6 reglas", "6 rules")}</Tag>
      </Link>

      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
