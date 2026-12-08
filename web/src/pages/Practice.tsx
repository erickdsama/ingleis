import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, type NewsItem, type PracticeSession, type Skill } from "../api/client";
import { BottomNav, Cta, Mascot, Tag, TopTitle, C } from "../components/ui";
import { t } from "../lib/i18n";

type Mode = {
  mode: string;
  title: string;
  tag: string;
  bg: string;
  ink: string;
  what: string;
  chips?: string[];
  soon?: boolean;
  mascot: { color: string; mood: "smile" | "oh" | "wow" | "calm" };
};

const DEFAULT_FOCUS = ["present_perfect", "past_simple", "conditionals"];

const deck = (): Mode[] => [
  { mode: "news", title: t("Noticias del día", "News of the day"), tag: t("Hoy", "Today"), bg: C.coral, ink: C.bg,
    what: t("Elige un titular de hoy sobre lo que te interesa y platícalo: qué entiendes, qué opinas.", "Pick one of today's headlines on your interests and talk about it: what you get, what you think."), mascot: { color: C.aqua, mood: "calm" } },
  { mode: "situation", title: t("Situaciones", "Situations"), tag: t("Trabajo", "Work"), bg: C.bg, ink: C.white,
    what: t("Un momento real de tu trabajo: un standup, explicar un bug, pedir más tiempo.", "A real moment from your work: a standup, explaining a bug, asking for more time."), mascot: { color: C.coral, mood: "smile" } },
  { mode: "story", title: t("Cuenta una historia", "Tell a story"), tag: "4/3/2", bg: C.aqua, ink: C.bg,
    what: t("Cuentas lo mismo tres veces, cada vez con menos tiempo. Ganas fluidez rápido.", "You tell the same story three times, with less time each round. Fluency comes fast."), mascot: { color: C.periwinkle, mood: "wow" } },
  { mode: "shadowing", title: "Shadowing", tag: t("Pronunciación", "Pronunciation"), bg: C.surface, ink: C.white,
    what: t("Oyes una frase natural y la repites igual. Ves qué palabras no se entendieron, tu ritmo y tu entonación.", "Hear a natural phrase and say it the same way. See which words didn't come through, your rhythm and your intonation."), mascot: { color: C.aqua, mood: "oh" } },
  { mode: "free", title: t("Plática libre", "Free talk"), tag: t("3 ideas", "3 ideas"), bg: C.white, ink: C.bg,
    what: t("Platica de lo que quieras. Te damos 3 ideas por si no sabes por dónde empezar.", "Talk about anything. You get 3 ideas in case you don't know where to start."), mascot: { color: C.mustard, mood: "smile" } },
  { mode: "structures", title: t("Estructuras", "Structures"), tag: t("Para ti", "For you"), bg: C.mustard, ink: C.bg,
    what: t("Una plática donde vas a usar mucho la que elijas.", "A talk where you'll use the one you pick a lot."), mascot: { color: C.coral, mood: "oh" } },
  { mode: "meeting", title: t("Tu junta real", "Your real meeting"), tag: t("Subir", "Upload"), bg: C.surface, ink: C.white,
    what: t("Sube la grabación de una junta donde hablaste en inglés. Te corrijo solo a ti.", "Upload a recording of a meeting where you spoke English. I only correct you."), mascot: { color: C.mustard, mood: "wow" } },
];

/** Practice on your own: pick the length, then a mode. The server picks the topic from the profile. */
export default function Practice() {
  const nav = useNavigate();
  const [minutes, setMinutes] = useState(15);
  const [busy, setBusy] = useState(false);
  const [params] = useSearchParams();
  const [open, setOpen] = useState(params.get("modo") ?? "structures");
  const [news, setNews] = useState<NewsItem[] | null>(null);
  const [pick, setPick] = useState<string | null>(params.get("noticia"));

  useEffect(() => {
    if (open !== "news" || news) return;
    api<NewsItem[]>("/v1/news")
      .then((n) => {
        setNews(n.slice(0, 3));
        setPick((p) => p ?? n[0]?.id ?? null);
      })
      .catch(() => setNews([]));
  }, [open, news]);

  // Estructuras: your weakest skills to pick from (the weakest is preselected).
  const [weak, setWeak] = useState<{ key: string; name: string }[] | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  useEffect(() => {
    if (open !== "structures" || weak) return;
    api<Skill[]>("/v1/skills")
      .then((all) => {
        const grammar = all.filter((k) => k.kind === "grammar");
        let list = grammar.filter((k) => k.level === "practicing").sort((a, b) => (a.score ?? 0) - (b.score ?? 0));
        if (!list.length) list = grammar.filter((k) => DEFAULT_FOCUS.includes(k.key));
        const top = list.slice(0, 3).map((k) => ({ key: k.key, name: k.name.split(" (")[0] }));
        setWeak(top);
        setFocus((f) => f ?? top[0]?.key ?? null);
      })
      .catch(() => setWeak([]));
  }, [open, weak]);

  const go = async (mode: string) => {
    setBusy(true);
    try {
      // Let the card animation play while the session is created, so the jump feels like one motion.
      const [s] = await Promise.all([
        api<PracticeSession>("/v1/sessions", {
          method: "POST",
          json: { mode, planned_minutes: minutes, plan: mode === "news" && pick ? { news_id: pick } : mode === "structures" && focus ? { skill: focus } : {} },
        }),
        new Promise((r) => setTimeout(r, 380)),
      ]);
      nav(`/sesion/${s.id}`);
    } catch {
      setBusy(false);
    }
  };

  return (
    <main className="screen on-periwinkle">
      <TopTitle title={t("Practicar", "Practice")} />
      <div style={{ display: "flex", gap: 8 }}>
        {[15, 30, 45].map((m) => (
          <button
            key={m}
            onClick={() => setMinutes(m)}
            className="mono"
            style={{ flex: 1, height: 44, borderRadius: 22, border: 0, fontSize: 13, textTransform: "none", background: minutes === m ? C.bg : "rgba(255,255,255,0.16)", color: C.white }}
          >
            {m} min
          </button>
        ))}
      </div>
      <div className={`deck${busy ? " launching" : ""}`}>
        {deck().map((d, i) => {
          const isOpen = d.mode === open;
          return (
            <div
              key={d.mode}
              className={`card${isOpen ? " last" : ""}`}
              role="button"
              tabIndex={0}
              aria-expanded={isOpen}
              onClick={() => !busy && setOpen(d.mode)}
              onKeyDown={(e) => e.key === "Enter" && setOpen(d.mode)}
              style={{ background: d.bg, color: d.ink, zIndex: i + 1, cursor: isOpen ? "default" : "pointer" }}
            >
              <span className="row between" style={{ alignItems: "flex-start", width: "100%" }}>
                <span className={isOpen ? "h-lg deck-title" : "h-md deck-title"} style={{ opacity: d.soon ? 0.6 : 1 }}>
                  {d.title}
                </span>
                <span className="mono">{d.tag}</span>
              </span>
              {isOpen && (
                <span className="reveal">
                  {!(d.mode === "news" && news?.length) && (
                    <span className={d.mode === "structures" ? "what-text" : undefined} style={{ fontSize: 16, lineHeight: 1.4, maxWidth: 300 }}>{d.what}</span>
                  )}
                  {d.mode === "structures" && (
                    <span className="focus-chips" onClick={(e) => e.stopPropagation()}>
                      {weak === null && <span className="mono" style={{ opacity: 0.7 }}>{t("Buscando tu punto débil…", "Finding your weak spot…")}</span>}
                      {weak?.map((w) => (
                        <button key={w.key} type="button" className={`focus-chip${focus === w.key ? " on" : ""}`} onClick={() => setFocus(w.key)} aria-pressed={focus === w.key}>
                          {w.name}
                        </button>
                      ))}
                    </span>
                  )}
                  {d.mode === "news" && (
                    <span style={{ display: "flex", flexDirection: "column", gap: 8 }} onClick={(e) => e.stopPropagation()}>
                      {news === null && <span className="mono" style={{ opacity: 0.7 }}>{t("Buscando titulares…", "Finding headlines…")}</span>}
                      {news?.length === 0 && <span style={{ fontSize: 15 }}>{t("No encontré titulares ahora. Si empiezas, platicamos de lo que tú quieras.", "No headlines right now. If you start, we'll talk about whatever you like.")}</span>}
                      {news?.map((n) => (
                        <button key={n.id} type="button" className={`headline${pick === n.id ? " on" : ""}`} onClick={() => setPick(n.id)}>
                          <span className="headline-title">{n.title}</span>
                          <span className="mono" style={{ fontSize: 10, opacity: 0.7 }}>{n.domain}</span>
                        </button>
                      ))}
                      {news !== null && (
                        <Link to="/perfil/noticias" className="mono" style={{ fontSize: 11, opacity: 0.8, color: "inherit" }}>{t("Elegir tus fuentes →", "Choose your sources →")}</Link>
                      )}
                    </span>
                  )}
                  {d.chips && (
                    <span className="chips" style={{ gap: 8 }}>
                      {d.chips.map((c, k) => (
                        <Tag key={c} dot={[C.coral, C.periwinkle, C.aqua][k % 3]} light>{c}</Tag>
                      ))}
                    </span>
                  )}
                  <span style={{ marginTop: "auto", display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12 }}>
                    <span style={{ flex: 1 }} onClick={(e) => e.stopPropagation()}>
                      {d.soon ? (
                        <span className="mono" style={{ opacity: 0.7 }}>{t("Muy pronto", "Coming soon")}</span>
                      ) : (
                        d.mode === "situation" ? (
                          <Cta tone="white" icon="arrow" to="/practicar/situaciones">{t("Elegir situación", "Pick a situation")}</Cta>
                        ) : d.mode === "meeting" ? (
                          <Cta tone="white" icon="plus" to="/practicar/junta">{t("Subir grabación", "Upload recording")}</Cta>
                        ) : d.mode === "shadowing" ? (
                          <Cta tone="white" icon="arrow" to="/practicar/shadowing">{t("Empezar · 5 frases", "Start · 5 phrases")}</Cta>
                        ) : (
                          <Cta tone={d.bg === C.bg ? "white" : "dark"} icon="mic" disabled={busy} onClick={() => void go(d.mode)}>
                            {busy ? t("Preparando…", "Getting ready…") : `${t("Empezar", "Start")} · ${minutes} min`}
                          </Cta>
                        )
                      )}
                    </span>
                    <Mascot color={d.mascot.color} size={64} rotate={-6} mood={d.mascot.mood} />
                  </span>
                </span>
              )}
            </div>
          );
        })}
      </div>
      <BottomNav />
    </main>
  );
}
