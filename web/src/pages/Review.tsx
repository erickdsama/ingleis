import { useEffect, useRef, useState } from "react";
import { api, type ReviewDeck, type ReviewItem, type SayResult } from "../api/client";
import { Clip } from "../lib/clip";
import { auth } from "../lib/auth";
import { t } from "../lib/i18n";
import { tipFor } from "../lib/tips";
import { Link } from "react-router-dom";
import { BottomNav, Cta, Icon, Mascot, TopTitle, C } from "../components/ui";

const PEEK = [C.mustard, C.coral];

/** The review deck as a pile: the current fix big on top, the next two peeking below. Say the
 * better version out loud, then grade yourself; missed cards come back in a few minutes, the
 * rest after 1, 3, 7, 16 and 35 days. */
/** What a card is about: its skill, or "Pronunciación" for words from shadowing. */
function kindLabel(it: { skill_name: string | null; category: string }) {
  return it.skill_name ?? (it.category === "pronunciation" ? t("Pronunciación", "Pronunciation") : it.category);
}

export default function Review() {
  const [deck, setDeck] = useState<ReviewDeck | null>(null);
  const [queue, setQueue] = useState<ReviewItem[]>([]);
  const [done, setDone] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  // "Say it again": idle -> recording -> checking -> result (or error)
  const [say, setSay] = useState<"idle" | "recording" | "checking" | "error">("idle");
  const [result, setResult] = useState<SayResult | null>(null);
  const clip = useRef<Clip | null>(null);
  // The list of what's due comes first; the pile starts when you tap "Empezar".
  const [started, setStarted] = useState(false);
  const [flagging, setFlagging] = useState(false);

  useEffect(() => () => clip.current?.cancel(), []);

  useEffect(() => {
    api<ReviewDeck>("/v1/review").then((d) => {
      setDeck(d);
      setQueue(d.items);
    }).catch(() => setDeck({ due: 0, active: 0, mastered: 0, items: [] }));
  }, []);

  const submit = async (it: ReviewItem) => {
    const c = clip.current;
    if (!c) return;
    clip.current = null;
    const blob = await c.stop();
    setSay("checking");
    try {
      const r = await api<SayResult>(`/v1/review/${it.id}/say`, { method: "POST", body: blob, headers: { "Content-Type": blob.type.split(";")[0] } });
      setResult(r);
      setSay("idle");
    } catch {
      setSay("error");
    }
  };

  const toggleMic = async () => {
    const it = queue[0];
    if (!it) return;
    if (say === "recording") return submit(it);
    setResult(null);
    try {
      clip.current = new Clip();
      // Stops by itself after 10 s and is checked as if the learner had tapped.
      await clip.current.start(10_000, () => void submit(it));
      setSay("recording");
    } catch {
      clip.current = null;
      setSay("error");
    }
  };

  const answer = async (path: string, body: object) => {
    const it = queue[0];
    if (!it) return;
    setBusy(true);
    try {
      await api(`/v1/review/${it.id}${path}`, { method: "POST", json: body });
      setQueue(queue.slice(1));
      setDone(done + 1);
      setRevealed(false);
      setResult(null);
      setSay("idle");
    } finally {
      setBusy(false);
    }
  };

  if (!deck) return <main className="screen" />;
  const total = done + queue.length;
  const it = queue[0];

  if (!it)
    return (
      <main className="screen">
        <TopTitle title={t("Repaso", "Review")} />
        <div className="card aqua big" style={{ flex: "1 1 auto", justifyContent: "space-between", minHeight: 360 }}>
          <span className="mono">{done ? t(`Listo · ${done} repasados`, `Done · ${done} reviewed`) : deck.active ? t("Nada pendiente hoy", "Nothing due today") : t("Todavía nada", "Nothing yet")}</span>
          <span className="h-xl">{done ? t("¡Repaso hecho!", "Review done!") : deck.active ? t("Vas al día", "All caught up") : t("Aquí van tus correcciones", "Your fixes go here")}</span>
          <p style={{ fontSize: 15 }}>
            {deck.active || done
              ? t(`Tienes ${deck.active} arreglos en rotación y ${deck.mastered} dominados. Vuelven a salir justo antes de que se te olviden.`, `You have ${deck.active} fixes in rotation and ${deck.mastered} mastered. They come back right before you'd forget them.`)
              : t("Después de cada plática salen tus 3 arreglos más útiles: lo que dijiste, cómo suena mejor y por qué. Vuelven a salir hasta que se te queden.", "After each talk you get your 3 most useful fixes: what you said, what sounds better and why. They keep coming back until they stick.")}
          </p>
          <span style={{ alignSelf: "flex-end" }}>
            <Mascot color={C.periwinkle} size={110} rotate={-6} mood="smile" />
          </span>
        </div>
        <BottomNav />
      </main>
    );

  if (!started && done === 0)
    return (
      <main className="screen">
        <TopTitle title={t("Para hoy", "For today")} />
        <div className="card coral" style={{ borderRadius: 30, padding: 20, flexDirection: "row", alignItems: "flex-end", minHeight: 120 }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span className="big-num">{queue.length}</span>
            <span className="h-sm">{queue.length === 1 ? t("arreglo", "fix") : t("arreglos", "fixes")} · {t("unos", "about")} {Math.max(1, Math.round(queue.length * 0.6))} min</span>
          </span>
          <Mascot color={C.mustard} size={78} rotate={-6} mood="smile" />
        </div>
        <p className="lead">{t("Cada arreglo vuelve a salir después de 1, 3, 7, 16 y 35 días mientras te salga bien.", "Each fix comes back after 1, 3, 7, 16 and 35 days as long as you get it right.")}</p>
        <div className="due-list" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {queue.slice(0, 5).map((q, k) => (
            <div key={q.id} className="tip-row" style={{ background: k < 3 ? [C.aqua, C.mustard, C.periwinkle][k] : C.surface, color: k === 2 || k >= 3 ? C.white : C.bg }}>
              <span style={{ minWidth: 0 }}>
                <span className="name clamp1" style={{ fontSize: 19, display: "block" }}>{q.better}</span>
                <span className="mono" style={{ fontSize: 10.5, opacity: 0.75 }}>{kindLabel(q)}</span>
              </span>
              <span className="mono" style={{ flex: "none", fontSize: 11 }}>{q.step === 0 ? t("Nuevo", "New") : `${t("Día", "Day")} ${[1, 3, 7, 16, 35][Math.min(q.step, 5) - 1]}`}</span>
            </div>
          ))}
          {queue.length > 5 && <span className="section-label">{t(`y ${queue.length - 5} más`, `and ${queue.length - 5} more`)}</span>}
        </div>
        <span className="spacer" />
        <Cta onClick={() => setStarted(true)}>{t("Empezar repaso", "Start review")}</Cta>
        <BottomNav />
      </main>
    );

  return (
    <main className="screen">
      <TopTitle title={t("Repaso", "Review")} right={<span className="mono muted">{done + 1} / {total}</span>} />
      <div className="steps">
        <span className="bars">
          {Array.from({ length: total }, (_, i) => <span key={i} className={i <= done ? "on" : ""} />)}
        </span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", flex: "1 1 auto" }}>
        <div className="card aqua big" style={{ gap: 14, flex: "1 1 auto", position: "relative", zIndex: 3 }}>
          <span className="row between">
            <span className="mono">{done + 1} · {kindLabel(it)}</span>
            {it.category === "pronunciation" ? (
              <Link to={`/practicar/shadowing?item=r-${it.id}`} className="mono" style={{ background: C.bg, color: C.white, borderRadius: 14, padding: "6px 10px", textTransform: "none" }}>
                {t("Oír el modelo", "Hear the model")}
              </Link>
            ) : tipFor(it.skill_key) ? (
              <Link to={`/tips/${tipFor(it.skill_key)!.id}`} className="mono" style={{ background: C.bg, color: C.white, borderRadius: 14, padding: "6px 10px", textTransform: "none" }}>
                {t("Ver la regla", "See the rule")}
              </Link>
            ) : (
              it.reps > 0 && <span className="mono">{t(`${it.reps}ª vez`, `time ${it.reps}`)}</span>
            )}
          </span>
          <div style={{ background: "rgba(28,28,28,0.08)", borderRadius: 20, padding: "12px 14px", display: "flex", alignItems: "center", gap: 12 }}>
            {it.has_audio && <PlayOwn key={it.id} itemId={it.id} />}
            <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
              {it.category === "pronunciation" ? (
                <>
                  <span className="mono" style={{ fontSize: 11 }}>{t("No se entendió", "Not clear")}</span>
                  <p style={{ fontSize: 15 }}><b>{it.said}</b></p>
                </>
              ) : (
                <>
                  <span className="mono" style={{ fontSize: 11 }}>{t("Dijiste", "You said")}</span>
                  <p style={{ textDecoration: "line-through", opacity: 0.6, fontSize: 15 }}>{it.said}</p>
                </>
              )}
            </span>
          </div>
          <span className="mono">{t("Mejor", "Better")}</span>
          {revealed ? (
            <>
              <span className="h-xl" style={{ fontSize: 38 }}>
                {result
                  ? result.words.map((w, i) => (
                      <span key={i} style={w.hit ? undefined : { color: "#c4473a", textDecoration: "underline wavy", textUnderlineOffset: 6 }}>
                        {w.w}{" "}
                      </span>
                    ))
                  : it.better}
              </span>
              {result ? (
                <p style={{ fontSize: 15 }}>
                  <b>{result.ok ? t("¡Así se dice!", "That's how you say it!") : result.words.some((w) => w.fix && !w.hit) ? t("Casi. Fíjate en lo que está en rojo.", "Almost. Look at the part in red.") : t("Casi. Inténtalo otra vez.", "Almost. Try again.")}</b>
                  <br />
                  <span style={{ opacity: 0.7 }}>{t("Te escuché", "I heard")}: “{result.heard || "…"}”</span>
                </p>
              ) : (
                <p style={{ fontSize: 15 }}>{it.why}</p>
              )}
              <button className={`say-mic${say === "recording" ? " on" : ""}`} disabled={say === "checking" || busy} onClick={() => void toggleMic()}>
                <span className="say-mic-icon"><Icon name="mic" size={20} stroke={2.2} /></span>
                <span>
                  {say === "recording" ? t("Escuchando… toca al acabar", "Listening… tap when done") : say === "checking" ? t("Revisando…", "Checking…") : say === "error" ? t("No pude escucharte. Otra vez", "I couldn't hear you. Again") : result ? t("Decirlo otra vez", "Say it again") : t("Dilo en voz alta", "Say it out loud")}
                </span>
              </button>
            </>
          ) : (
            <button
              onClick={() => setRevealed(true)}
              style={{ flex: "1 1 auto", minHeight: 110, border: "2px dashed rgba(28,28,28,0.35)", borderRadius: 22, background: "transparent", color: C.bg, fontSize: 15, padding: 16 }}
            >
              {t("Dilo tú primero, en voz alta, como lo dirías bien.", "Say it first, out loud, the way you'd say it right.")}
              <br />
              <b>{t("Toca para ver la respuesta", "Tap to see the answer")}</b>
            </button>
          )}
          <span className="spacer" />
          <span style={{ position: "absolute", right: 14, bottom: 12, opacity: revealed ? 1 : 0.9 }}>
            <Mascot color={C.periwinkle} size={60} rotate={-8} mood={revealed ? "smile" : "oh"} />
          </span>
        </div>
        {queue.slice(1, 3).map((n, i) => (
          <div key={n.id} className="card peek" style={{ background: PEEK[i], marginTop: -26, paddingTop: 36, borderRadius: "0 0 26px 26px", zIndex: 2 - i }}>
            <span className="row between">
              <span className="h-sm" style={{ fontSize: 20 }}>{done + 2 + i} · {n.better.length > 28 ? n.better.slice(0, 28) + "…" : n.better}</span>
              <span className="mono">{kindLabel(n)}</span>
            </span>
          </div>
        ))}
      </div>
      {revealed ? (
        <div className="cta-row">
          <Cta tone={result && !result.ok ? "white" : "dark"} icon={null} disabled={busy} onClick={() => void answer("", { result: "again" })}>{t("Otra vez", "Again")}</Cta>
          <Cta disabled={busy} tone={result && !result.ok ? "dark" : "white"} icon="check" onClick={() => void answer("", { result: "good" })}>{t("Me salió", "Got it")}</Cta>
        </div>
      ) : (
        <Cta onClick={() => setRevealed(true)}>{t("Ver la respuesta", "See the answer")}</Cta>
      )}
      <button
        className="mono muted"
        disabled={busy}
        style={{ background: "none", border: 0, textTransform: "none", fontSize: 13, padding: 6 }}
        onClick={() => setFlagging(true)}
      >
        ⚑ {t("¿Esto no era un error? Quítalo", "Wasn't this a mistake? Remove it")}
      </button>
      <BottomNav />
      {flagging && (
        <FlagSheet
          onClose={() => setFlagging(false)}
          onPick={(reason) => {
            setFlagging(false);
            void answer("/flag", { reason });
          }}
        />
      )}
    </main>
  );
}

const flagReasons = () => [
  { id: "not_an_error", label: t("Lo que dije ya estaba bien", "What I said was already right") },
  { id: "unnatural", label: t("La versión nueva suena rara", "The new version sounds odd") },
  { id: "misheard", label: t("Me escuchó mal", "It misheard me") },
];

/** "Marcar": why a fix is wrong. Flagged fixes leave the deck and stop counting against you. */
function FlagSheet({ onPick, onClose }: { onPick: (reason: string) => void; onClose: () => void }) {
  const [pick, setPick] = useState<string | null>(null);
  const [other, setOther] = useState("");
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={t("¿Qué está mal con este arreglo?", "What's wrong with this fix?")} onClick={(e) => e.stopPropagation()}>
        <span className="sheet-handle" />
        <span className="h-md">{t("¿Qué está mal con este arreglo?", "What's wrong with this fix?")}</span>
        <p className="lead">{t("Los arreglos marcados salen del repaso y ya no cuentan en tu contra.", "Flagged fixes leave the review and no longer count against you.")}</p>
        {flagReasons().map((r) => (
          <button key={r.id} className={`sheet-option${pick === r.id ? " on" : ""}`} onClick={() => setPick(r.id)}>
            {r.label}
            {pick === r.id && <Icon name="check" size={16} stroke={2.6} />}
          </button>
        ))}
        <input
          className={`sheet-option${pick === "other" ? " on" : ""}`}
          placeholder={t("Otra cosa…", "Something else…")}
          value={other}
          maxLength={150}
          onFocus={() => setPick("other")}
          onChange={(e) => setOther(e.target.value)}
        />
        <Cta icon={null} disabled={!pick || (pick === "other" && !other.trim())} onClick={() => pick && onPick(pick === "other" ? `other: ${other.trim()}` : pick)}>
          {t("Marcarlo", "Flag it")}
        </Cta>
      </div>
    </div>
  );
}

/** Plays the learner's own recording of this moment (cut by the server around the correction). */
function PlayOwn({ itemId }: { itemId: string }) {
  const [state, setState] = useState<"idle" | "loading" | "playing" | "error">("idle");
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useRef<string | null>(null);
  useEffect(
    () => () => {
      audio.current?.pause();
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );
  const play = async () => {
    if (state === "playing") {
      audio.current?.pause();
      setState("idle");
      return;
    }
    try {
      if (!url.current) {
        setState("loading");
        const r = await fetch(`/v1/review/${itemId}/audio`, { headers: { Authorization: `Bearer ${auth.token() ?? ""}` } });
        if (!r.ok) throw new Error(String(r.status));
        url.current = URL.createObjectURL(await r.blob());
        audio.current = new Audio(url.current);
        audio.current.onended = () => setState("idle");
      }
      await audio.current!.play();
      setState("playing");
    } catch {
      setState("error");
    }
  };
  return (
    <button
      type="button"
      onClick={() => void play()}
      disabled={state === "loading" || state === "error"}
      aria-label={state === "error" ? t("Audio no disponible", "Audio not available") : t("Oír lo que dijiste", "Hear what you said")}
      title={state === "error" ? t("Audio no disponible", "Audio not available") : t("Oír lo que dijiste", "Hear what you said")}
      style={{ width: 40, height: 40, borderRadius: 20, border: 0, flex: "none", background: C.bg, color: C.white, display: "flex", alignItems: "center", justifyContent: "center", opacity: state === "error" ? 0.35 : 1 }}
    >
      <Icon name={state === "playing" ? "pause" : "play"} size={16} stroke={2.4} />
    </button>
  );
}
