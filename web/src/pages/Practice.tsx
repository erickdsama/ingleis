import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type PracticeSession } from "../api/client";
import { Mascot, Round, Tag, C } from "../components/ui";

const DECK = [
  { mode: "news", title: "Noticias del día", tag: "Pronto", bg: C.coral, ink: C.bg, soon: true },
  { mode: "situation", title: "Situaciones", tag: "Trabajo", bg: C.bg, ink: C.white },
  { mode: "story", title: "Cuenta una historia", tag: "4/3/2", bg: C.aqua, ink: C.bg },
  { mode: "free", title: "Plática libre", tag: "3 ideas", bg: C.white, ink: C.bg },
];

/** Practice on your own: pick the length, then a mode. The server picks the topic from the profile. */
export default function Practice() {
  const nav = useNavigate();
  const [minutes, setMinutes] = useState(15);
  const [busy, setBusy] = useState(false);

  const go = async (mode: string) => {
    setBusy(true);
    try {
      const s = await api<PracticeSession>("/v1/sessions", { method: "POST", json: { mode, planned_minutes: minutes } });
      nav(`/sesion/${s.id}`);
    } catch {
      setBusy(false);
    }
  };

  return (
    <main className="screen on-periwinkle">
      <div className="top-title">
        <Round icon="back" to="/" label="Inicio" />
        <h1 className="h-lg">Practicar</h1>
      </div>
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
      <div className="deck">
        {DECK.map((d, i) => (
          <button
            key={d.mode}
            className="card"
            disabled={busy || d.soon}
            onClick={() => void go(d.mode)}
            style={{ background: d.bg, color: d.ink, zIndex: i + 1, opacity: d.soon ? 1 : undefined }}
          >
            <span className="row between" style={{ alignItems: "flex-start", width: "100%" }}>
              <span className="h-md" style={{ fontSize: 32, opacity: d.soon ? 0.55 : 1 }}>{d.title}</span>
              <span className="mono">{d.tag}</span>
            </span>
          </button>
        ))}
        <button className="card mustard last" disabled={busy} onClick={() => void go("structures")} style={{ zIndex: 9 }}>
          <span className="row between" style={{ alignItems: "flex-start", width: "100%" }}>
            <span className="h-lg">Estructuras</span>
            <Round icon="arrow" tone="dark" />
          </span>
          <span className="chips" style={{ gap: 8 }}>
            <Tag dot={C.coral} light>past simple</Tag>
            <Tag dot={C.periwinkle} light>present perfect</Tag>
            <Tag dot={C.aqua} light>if…</Tag>
          </span>
          <span style={{ marginTop: "auto", alignSelf: "flex-end", display: "flex", alignItems: "flex-end" }}>
            <Mascot color={C.coral} size={84} rotate={-8} mood="oh" />
            <Mascot color={C.aqua} size={74} rotate={6} mood="smile" />
          </span>
        </button>
      </div>
    </main>
  );
}
