import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, type ShadowResult, type ShadowRound, type ShadowWord } from "../api/client";
import { BottomNav, C, Cta, Icon, Mascot, TopTitle } from "../components/ui";
import { Clip } from "../lib/clip";
import { t } from "../lib/i18n";
import { ModelVoice } from "../lib/modelVoice";
import "../skills.css";

type Mic = "idle" | "recording" | "checking" | "error";

const source = (k: string) =>
  ({
    pronunciation: t("Repaso de pronunciación", "Pronunciation review"),
    focus: t("Tema de tu semana", "Your week's focus"),
    yours: t("Tu frase corregida", "Your corrected sentence"),
    goal: t("Frase para tu meta", "A phrase for your goal"),
  })[k] ?? "";
const WORD_COLOR: Record<ShadowWord["status"], string | undefined> = { good: undefined, unclear: "#8a5a00", missed: "#c4473a" };

function Meter({ label, value }: { label: string; value: number | null }) {
  return (
    <span className="shadow-meter">
      <span className="mono">{label}</span>
      <b>{value ?? "–"}</b>
      <span className="track"><span style={{ width: `${value ?? 0}%`, background: value == null ? "transparent" : value >= 75 ? "#1f8a5b" : value >= 50 ? "#c98a00" : "#c4473a" }} /></span>
    </span>
  );
}

/** Shadowing: hear a natural phrase, say it the same way, see which words came through and how
 * close the rhythm and intonation were. Words that didn't come through go to the review deck. */
export default function Shadowing() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [round, setRound] = useState<ShadowRound | null>(null);
  const [failed, setFailed] = useState(false);
  const [i, setI] = useState(0);
  const [mic, setMic] = useState<Mic>("idle");
  const [res, setRes] = useState<ShadowResult | null>(null);
  const [scores, setScores] = useState<number[]>([]);
  const [weak, setWeak] = useState<string[]>([]);
  const [playing, setPlaying] = useState<"model" | "slow" | "mine" | null>(null);
  const [mine, setMine] = useState<string | null>(null);
  const clip = useRef<Clip | null>(null);
  const voice = useRef<ModelVoice | null>(null);
  const own = useRef<HTMLAudioElement | null>(null);

  const load = () => {
    setRound(null);
    api<ShadowRound>(`/v1/shadowing${params.get("item") ? `?item=${encodeURIComponent(params.get("item")!)}` : ""}`)
      .then((r) => {
        setRound(r);
        setI(0);
        setScores([]);
        setWeak([]);
      })
      .catch(() => setFailed(true));
  };
  useEffect(load, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  const phrase = round?.phrases[i];
  useEffect(() => {
    if (!phrase || !round) return;
    const v = new ModelVoice(phrase.id, phrase.text, round.voice === "browser");
    voice.current = v;
    void v.load();
    return () => v.dispose();
  }, [phrase, round]);
  useEffect(() => () => { clip.current?.cancel(); own.current?.pause(); }, []);
  useEffect(() => () => { if (mine) URL.revokeObjectURL(mine); }, [mine]);

  const listen = async (kind: "model" | "slow") => {
    if (!voice.current) return;
    setPlaying(kind);
    try {
      await voice.current.play(kind === "slow" ? 0.75 : 1);
    } finally {
      setPlaying(null);
    }
  };

  const playMine = async () => {
    if (!mine) return;
    voice.current?.stop();
    own.current?.pause();
    own.current = new Audio(mine);
    own.current.onended = () => setPlaying(null);
    setPlaying("mine");
    await own.current.play().catch(() => setPlaying(null));
  };

  const submit = async () => {
    const c = clip.current;
    if (!c || !phrase) return;
    clip.current = null;
    setMic("checking");
    try {
      const blob = await c.stop();
      setMine(URL.createObjectURL(blob));
      const r = await api<ShadowResult>(`/v1/shadowing/${encodeURIComponent(phrase.id)}/attempt`, {
        method: "POST",
        body: blob,
        headers: { "Content-Type": blob.type.split(";")[0] || "audio/webm" },
      });
      setRes(r);
      setMic("idle");
    } catch {
      setMic("error");
    }
  };

  const toggle = async () => {
    if (mic === "recording") return submit();
    voice.current?.stop();
    setRes(null);
    try {
      clip.current = new Clip();
      await clip.current.start(15_000, () => void submit());
      setMic("recording");
    } catch {
      clip.current = null;
      setMic("error");
    }
  };

  const next = () => {
    if (res) {
      setScores([...scores, res.scores.overall]);
      setWeak([...new Set([...weak, ...res.weak])]);
    }
    setRes(null);
    setMine(null);
    setMic("idle");
    setI(i + 1);
  };

  const avg = useMemo(() => (scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0), [scores]);

  if (failed)
    return (
      <main className="screen">
        <TopTitle title="Shadowing" />
        <p className="lead">{t("No pude cargar las frases. Intenta en un momento.", "Couldn't load the phrases. Try again in a moment.")}</p>
        <span className="spacer" />
        <BottomNav />
      </main>
    );
  if (!round) return <main className="screen"><TopTitle title="Shadowing" /><span className="spacer" /><BottomNav /></main>;

  if (!phrase)
    return (
      <main className="screen">
        <TopTitle title="Shadowing" />
        <div className="card aqua" style={{ borderRadius: 30, padding: 22, gap: 10, flexDirection: "row", alignItems: "flex-end" }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="mono">{t("Ronda terminada", "Round done")} · {scores.length} {t("frases", "phrases")}</span>
            <span className="big-num">{avg}</span>
            <span style={{ fontSize: 15 }}>{avg >= 75 ? t("Sonaste muy cerca del modelo.", "You sounded very close to the model.") : t("Cada ronda te acerca. Repite las que costaron.", "Every round gets you closer. Repeat the hard ones.")}</span>
          </span>
          <Mascot color={C.periwinkle} size={76} mood={avg >= 75 ? "wow" : "smile"} />
        </div>
        {weak.length > 0 && (
          <div className="card surface" style={{ gap: 10 }}>
            <span className="mono" style={{ color: C.mustard }}>{t("Palabras a cuidar · van a tu repaso", "Words to watch · added to your review")}</span>
            <span style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {weak.slice(0, 8).map((w) => (
                <span key={w} className="tag">{w}</span>
              ))}
            </span>
          </div>
        )}
        <span className="spacer" />
        <Cta tone="coral" icon="arrow" onClick={() => nav("/")}>{t("Ahora tu sesión de hoy", "Now today's session")}</Cta>
        <Cta tone="dark" icon={null} onClick={load}>{t("Otra ronda", "Another round")}</Cta>
        <BottomNav />
      </main>
    );

  const total = round.phrases.length;
  const times = res?.model_times ?? null;
  return (
    <main className="screen">
      <TopTitle title="Shadowing" right={<span className="mono muted">{i + 1} / {total}</span>} />
      <div className="steps" style={{ marginTop: -4 }}>
        <span className="bars">
          {round.phrases.map((_, k) => <span key={k} className={k < i ? "on" : ""} style={k === i ? { background: C.aqua } : undefined} />)}
        </span>
      </div>
      <div className="card aqua shadow-card">
        <span className="row between">
          <span className="mono">{source(phrase.source)}{phrase.source === "focus" && round.focus_name ? ` · ${round.focus_name}` : ""}</span>
          {round.voice === "browser" && <span className="mono" style={{ opacity: 0.6 }}>{t("Voz del navegador", "Browser voice")}</span>}
        </span>
        <p className="shadow-text">
          {(res?.words ?? phrase.text.split(" ").map((w) => ({ w, status: "good" as const, heard: null, prob: null }))).map((w, k) => {
            const watch = !res && phrase.words.some((x) => w.w.toLowerCase().startsWith(x.toLowerCase()));
            return (
              <button
                key={k}
                type="button"
                className={`shadow-word ${res ? w.status : ""}${watch ? " watch" : ""}`}
                style={{ color: res ? WORD_COLOR[w.status] : undefined }}
                onClick={() => void voice.current?.playWord(w.w, times?.[k] ?? null)}
                title={w.heard ? t(`Sonó como “${w.heard}”`, `Sounded like “${w.heard}”`) : t("Oír esta palabra", "Hear this word")}
              >
                {w.w}
              </button>
            );
          })}
        </p>
        {res ? (
          <>
            {res.words.some((w) => w.status === "missed" && w.heard) && (
              <span className="shadow-heard">
                {res.words.filter((w) => w.status === "missed" && w.heard).slice(0, 2).map((w) => t(`“${w.w}” sonó como “${w.heard}”`, `“${w.w}” sounded like “${w.heard}”`)).join(" · ")}
              </span>
            )}
            <span className="shadow-meters">
              <Meter label={t("Palabras", "Words")} value={res.scores.words} />
              <Meter label={t("Ritmo", "Rhythm")} value={res.scores.rhythm} />
              <Meter label={t("Entonación", "Intonation")} value={res.scores.intonation} />
            </span>
            {res.tips[0] && <span style={{ fontSize: 14, lineHeight: 1.35 }}>{res.tips[0]}</span>}
          </>
        ) : (
          <>
            <span style={{ fontSize: 14, lineHeight: 1.35, opacity: 0.8 }}>
              {phrase.note_es || phrase.why_es || t("Escucha, y repítela igual: mismas pausas, misma música.", "Listen, then say it the same way: same pauses, same melody.")} {phrase.words.length > 0 && <b>{t("Cuida", "Watch")}: {phrase.words.join(", ")}.</b>}
            </span>
            <span className="shadow-how">
              <span><b>1</b> {t("Escucha el modelo (o lento)", "Listen to the model (or slow)")}</span>
              <span><b>2</b> {t("Repítela igual, sin pausas de más", "Say it the same way, no extra pauses")}</span>
              <span><b>3</b> {t("Toca una palabra para oírla sola", "Tap a word to hear it alone")}</span>
            </span>
          </>
        )}
        <span className="spacer" />
        <span className="row between" style={{ alignItems: "flex-end" }}>
          <span className="shadow-plays">
            <button type="button" className={`shadow-play${playing === "model" ? " on" : ""}`} onClick={() => void listen("model")} aria-label={t("Escuchar el modelo", "Play the model")}>
              <Icon name="play" size={16} /> {t("Modelo", "Model")}
            </button>
            <button type="button" className={`shadow-play light${playing === "slow" ? " on" : ""}`} onClick={() => void listen("slow")} aria-label={t("Escuchar lento", "Play slowly")}>
              {t("Lento", "Slow")}
            </button>
            {mine && (
              <button type="button" className={`shadow-play light${playing === "mine" ? " on" : ""}`} onClick={() => void playMine()} aria-label={t("Escuchar mi voz", "Play my voice")}>
                {t("Tú", "You")}
              </button>
            )}
          </span>
          <Mascot color={C.periwinkle} size={52} rotate={-6} mood={res ? (res.scores.overall >= 75 ? "wow" : "calm") : mic === "recording" ? "oh" : "smile"} />
        </span>
      </div>
      {mic === "error" && <span style={{ fontSize: 14 }}>{t("No pude escucharte. Revisa el micrófono e intenta otra vez.", "I couldn't hear you. Check the microphone and try again.")}</span>}
      {res ? (
        <div className="cta-row">
          <Cta tone="dark" icon={null} onClick={() => void toggle()}>{t("Otra vez", "Again")}</Cta>
          <Cta icon="arrow" onClick={next}>{i + 1 === total ? t("Terminar", "Finish") : t("Siguiente", "Next")}</Cta>
        </div>
      ) : (
        <button className={`say-mic${mic === "recording" ? " on" : ""}`} style={{ height: 60, alignSelf: "stretch", background: C.white, color: C.bg, fontSize: 16 }} disabled={mic === "checking"} onClick={() => void toggle()}>
          <span className="say-mic-icon"><Icon name="mic" size={20} stroke={2.2} /></span>
          <span>{mic === "recording" ? t("Escuchando… toca al acabar", "Listening… tap when done") : mic === "checking" ? t("Comparando con el modelo…", "Comparing with the model…") : t("Toca y repítela igual", "Tap and say it the same way")}</span>
        </button>
      )}
      <BottomNav />
    </main>
  );
}
