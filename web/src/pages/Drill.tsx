import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { api, type PracticeSession } from "../api/client";
import { BottomNav, C, Cta, Icon, Mascot, Tag, TopTitle } from "../components/ui";
import { Clip } from "../lib/clip";
import { TIP_BY_ID } from "../lib/tips";
import "../skills.css";

type Check = { heard: string; ok: boolean; targets: { w: string; hit: boolean }[] };
type Mic = "idle" | "recording" | "checking" | "error";

/** Quick drill after a grammar tip: short situations you answer out loud, checked for the target words. */
export default function Drill() {
  const { id = "" } = useParams();
  const tip = TIP_BY_ID[id];
  const nav = useNavigate();
  const [i, setI] = useState(0);
  const [mic, setMic] = useState<Mic>("idle");
  const [res, setRes] = useState<Check | null>(null);
  const [last, setLast] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [busy, setBusy] = useState(false);
  const clip = useRef<Clip | null>(null);

  useEffect(() => () => clip.current?.cancel(), []);
  if (!tip) return <Navigate to="/tips" replace />;
  const cards = tip.cards;
  const card = cards[i];

  const submit = async () => {
    const c = clip.current;
    if (!c) return;
    clip.current = null;
    setMic("checking");
    try {
      const blob = await c.stop();
      const q = card.targets.map((t) => `targets=${encodeURIComponent(t)}`).join("&");
      const r = await api<Check>(`/v1/drill/check?${q}`, { method: "POST", body: blob, headers: { "Content-Type": blob.type || "audio/webm" } });
      setRes(r);
      setMic("idle");
    } catch (e) {
      void e;
      setMic("error");
    }
  };

  const toggle = async () => {
    if (mic === "recording") return submit();
    setRes(null);
    try {
      clip.current = new Clip();
      await clip.current.start(12_000, () => void submit());
      setMic("recording");
    } catch {
      clip.current = null;
      setMic("error");
    }
  };

  const next = () => {
    if (res) {
      setLast(res.heard);
      if (res.ok) setScore(score + 1);
    }
    setRes(null);
    setMic("idle");
    setI(i + 1);
  };

  const talk = async () => {
    setBusy(true);
    try {
      const s = await api<PracticeSession>("/v1/sessions", { method: "POST", json: { mode: "structures", planned_minutes: 15, plan: { skill: tip.drill } } });
      nav(`/sesion/${s.id}`);
    } catch {
      setBusy(false);
    }
  };

  if (!card)
    return (
      <main className="screen">
        <TopTitle title={tip.title} />
        <div className="card mustard" style={{ borderRadius: 30, padding: 22, gap: 10, flexDirection: "row", alignItems: "flex-end" }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="mono">Drill terminado</span>
            <span className="big-num">{score} / {cards.length}</span>
            <span style={{ fontSize: 15 }}>{score === cards.length ? "Todas con las palabras clave. ¡Bien!" : "Las que faltaron vuelven a salir cuando platiques."}</span>
          </span>
          <Mascot color={C.aqua} size={76} mood={score === cards.length ? "wow" : "smile"} />
        </div>
        <span className="spacer" />
        <Cta tone="coral" icon="mic" disabled={busy} onClick={() => void talk()}>Úsalo en una plática · 15 min</Cta>
        <Cta tone="dark" icon={null} onClick={() => { setI(0); setScore(0); setLast(null); }}>Otra vuelta</Cta>
        <BottomNav />
      </main>
    );

  return (
    <main className="screen">
      <TopTitle title={tip.title} right={<span className="mono muted">{i + 1} / {cards.length}</span>} />
      <div className="steps" style={{ marginTop: -4 }}>
        <span className="bars">
          {cards.map((_, k) => <span key={k} className={k < i ? "on" : ""} style={k === i ? { background: C.mustard } : undefined} />)}
        </span>
      </div>
      <div className="card mustard drill-pattern" style={{ borderRadius: 26, padding: 14, gap: 8 }}>
        <span className="row between">
          <span className="mono">El patrón</span>
          <Link to={`/tips/${tip.id}`} className="pill-link" style={{ height: 28, fontSize: 11 }}>Regla completa</Link>
        </span>
        <div className="pair">
          {tip.pair.map((p) => (
            <span key={p.t}><b>{p.t}</b><small>{p.s}</small></span>
          ))}
        </div>
      </div>
      <div className="card coral" style={{ borderRadius: 30, padding: 18, gap: 10, flex: "1 1 auto", minHeight: 200 }}>
        <span className="mono">Situación</span>
        <p style={{ fontSize: 18, lineHeight: 1.35 }}>{card.situation}</p>
        <span className="mono" style={{ marginTop: 4 }}>Dilo con</span>
        <span className="chips" style={{ gap: 8, display: "flex", flexWrap: "wrap" }}>
          {card.targets.map((t) => {
            const hit = res?.targets.find((x) => x.w === t)?.hit;
            return (
              <Tag key={t} light dot={hit === undefined ? C.bg : hit ? "#1f8a5b" : "#c4473a"}>{t}</Tag>
            );
          })}
        </span>
        {res && (
          <span style={{ display: "flex", flexDirection: "column", gap: 6, background: "rgba(28,28,28,0.1)", borderRadius: 18, padding: "10px 12px" }}>
            <span style={{ fontSize: 14 }}><b>{res.ok ? "¡Eso!" : "Casi."}</b> Te escuché: “{res.heard || "…"}”</span>
            <span style={{ fontSize: 14 }}>Así suena natural: <b>{card.answer}</b></span>
          </span>
        )}
        {mic === "error" && <span style={{ fontSize: 14 }}>No pude escucharte. Revisa el micrófono e intenta otra vez.</span>}
        <span className="spacer" />
        <span style={{ alignSelf: "flex-end" }}>
          <Mascot color={C.aqua} size={58} rotate={-6} mood={res ? (res.ok ? "wow" : "calm") : "oh"} />
        </span>
      </div>
      {last && !res && (
        <div className="card surface drill-last" style={{ padding: "12px 16px", gap: 4 }}>
          <span className="mono" style={{ color: C.mustard }}>La anterior · dijiste</span>
          <span style={{ fontSize: 15 }}>“{last}”</span>
        </div>
      )}
      {res ? (
        <div className="cta-row">
          <Cta tone="dark" icon={null} onClick={() => void toggle()}>Otra vez</Cta>
          <Cta icon="arrow" onClick={next}>{i + 1 === cards.length ? "Terminar" : "Siguiente"}</Cta>
        </div>
      ) : (
        <button className={`say-mic${mic === "recording" ? " on" : ""}`} style={{ height: 60, alignSelf: "stretch", background: C.white, color: C.bg, fontSize: 16 }} disabled={mic === "checking"} onClick={() => void toggle()}>
          <span className="say-mic-icon"><Icon name="mic" size={20} stroke={2.2} /></span>
          <span>{mic === "recording" ? "Escuchando… toca al acabar" : mic === "checking" ? "Revisando…" : "Toca y responde en voz alta"}</span>
        </button>
      )}
      <BottomNav />
    </main>
  );
}
