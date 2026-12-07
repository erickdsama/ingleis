import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, type NewsItem, type PracticeSession, type Skill } from "../api/client";
import { BottomNav, Cta, Mascot, Tag, TopTitle, C } from "../components/ui";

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

const DECK: Mode[] = [
  { mode: "news", title: "Noticias del día", tag: "Hoy", bg: C.coral, ink: C.bg,
    what: "Elige un titular de hoy sobre lo que te interesa y platícalo: qué entiendes, qué opinas.", mascot: { color: C.aqua, mood: "calm" } },
  { mode: "situation", title: "Situaciones", tag: "Trabajo", bg: C.bg, ink: C.white,
    what: "Un momento real de tu trabajo: un standup, explicar un bug, pedir más tiempo.", mascot: { color: C.coral, mood: "smile" } },
  { mode: "story", title: "Cuenta una historia", tag: "4/3/2", bg: C.aqua, ink: C.bg,
    what: "Cuentas lo mismo tres veces, cada vez con menos tiempo. Ganas fluidez rápido.", mascot: { color: C.periwinkle, mood: "wow" } },
  { mode: "shadowing", title: "Shadowing", tag: "Pronunciación", bg: C.surface, ink: C.white,
    what: "Oyes una frase natural y la repites igual. Ves qué palabras no se entendieron, tu ritmo y tu entonación.", mascot: { color: C.aqua, mood: "oh" } },
  { mode: "free", title: "Plática libre", tag: "3 ideas", bg: C.white, ink: C.bg,
    what: "Platica de lo que quieras. Te damos 3 ideas por si no sabes por dónde empezar.", mascot: { color: C.mustard, mood: "smile" } },
  { mode: "structures", title: "Estructuras", tag: "Para ti", bg: C.mustard, ink: C.bg,
    what: "Una plática donde vas a usar mucho la que elijas.", mascot: { color: C.coral, mood: "oh" } },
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
        setNews(n.slice(0, 2));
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
      <TopTitle title="Practicar" />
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
        {DECK.map((d, i) => {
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
                      {weak === null && <span className="mono" style={{ opacity: 0.7 }}>Buscando tu punto débil…</span>}
                      {weak?.map((w) => (
                        <button key={w.key} type="button" className={`focus-chip${focus === w.key ? " on" : ""}`} onClick={() => setFocus(w.key)} aria-pressed={focus === w.key}>
                          {w.name}
                        </button>
                      ))}
                    </span>
                  )}
                  {d.mode === "news" && (
                    <span style={{ display: "flex", flexDirection: "column", gap: 8 }} onClick={(e) => e.stopPropagation()}>
                      {news === null && <span className="mono" style={{ opacity: 0.7 }}>Buscando titulares…</span>}
                      {news?.length === 0 && <span style={{ fontSize: 15 }}>No encontré titulares ahora. Si empiezas, platicamos de lo que tú quieras.</span>}
                      {news?.map((n) => (
                        <button key={n.id} type="button" className={`headline${pick === n.id ? " on" : ""}`} onClick={() => setPick(n.id)}>
                          <span className="headline-title">{n.title}</span>
                          <span className="mono" style={{ fontSize: 10, opacity: 0.7 }}>{n.domain}</span>
                        </button>
                      ))}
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
                        <span className="mono" style={{ opacity: 0.7 }}>Muy pronto</span>
                      ) : (
                        d.mode === "situation" ? (
                          <Cta tone="white" icon="arrow" to="/practicar/situaciones">Elegir situación</Cta>
                        ) : d.mode === "shadowing" ? (
                          <Cta tone="white" icon="arrow" to="/practicar/shadowing">Empezar · 5 frases</Cta>
                        ) : (
                          <Cta tone={d.bg === C.bg ? "white" : "dark"} icon="mic" disabled={busy} onClick={() => void go(d.mode)}>
                            {busy ? "Preparando…" : `Empezar · ${minutes} min`}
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
