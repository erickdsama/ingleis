import { useEffect, useState } from "react";
import { api, type ReviewDeck, type ReviewItem } from "../api/client";
import { BottomNav, Cta, Mascot, TopTitle, C } from "../components/ui";

const PEEK = [C.mustard, C.coral];

/** The review deck as a pile: the current fix big on top, the next two peeking below. Say the
 * better version out loud, then grade yourself; missed cards come back in a few minutes, the
 * rest after 1, 3, 7, 16 and 35 days. */
export default function Review() {
  const [deck, setDeck] = useState<ReviewDeck | null>(null);
  const [queue, setQueue] = useState<ReviewItem[]>([]);
  const [done, setDone] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<ReviewDeck>("/v1/review").then((d) => {
      setDeck(d);
      setQueue(d.items);
    }).catch(() => setDeck({ due: 0, active: 0, mastered: 0, items: [] }));
  }, []);

  const answer = async (path: string, body: object) => {
    const it = queue[0];
    if (!it) return;
    setBusy(true);
    try {
      await api(`/v1/review/${it.id}${path}`, { method: "POST", json: body });
      setQueue(queue.slice(1));
      setDone(done + 1);
      setRevealed(false);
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
        <TopTitle title="Repaso" />
        <div className="card aqua" style={{ flex: "1 1 auto", borderRadius: 30, padding: 22, justifyContent: "space-between", minHeight: 360 }}>
          <span className="mono">{done ? `Listo · ${done} repasados` : deck.active ? "Nada pendiente hoy" : "Todavía nada"}</span>
          <span className="h-xl">{done ? "¡Repaso hecho!" : deck.active ? "Vas al día" : "Aquí van tus correcciones"}</span>
          <p style={{ fontSize: 15 }}>
            {deck.active || done
              ? `Tienes ${deck.active} arreglos en rotación y ${deck.mastered} dominados. Vuelven a salir justo antes de que se te olviden.`
              : "Después de cada plática salen tus 3 arreglos más útiles: lo que dijiste, cómo suena mejor y por qué. Vuelven a salir hasta que se te queden."}
          </p>
          <span style={{ alignSelf: "flex-end" }}>
            <Mascot color={C.periwinkle} size={110} rotate={-6} mood="smile" />
          </span>
        </div>
        <BottomNav />
      </main>
    );

  return (
    <main className="screen">
      <TopTitle title="Repaso" right={<span className="mono muted">{done + 1} / {total}</span>} />
      <div className="steps">
        <span className="bars">
          {Array.from({ length: total }, (_, i) => <span key={i} className={i <= done ? "on" : ""} />)}
        </span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", flex: "1 1 auto" }}>
        <div className="card aqua" style={{ borderRadius: 30, padding: 20, gap: 14, flex: "1 1 auto", position: "relative", zIndex: 3 }}>
          <span className="row between">
            <span className="mono">{done + 1} · {it.skill_name ?? it.category}</span>
            {it.reps > 0 && <span className="mono">{it.reps}ª vez</span>}
          </span>
          <div style={{ background: "rgba(28,28,28,0.08)", borderRadius: 20, padding: "12px 14px" }}>
            <span className="mono" style={{ fontSize: 11 }}>Dijiste</span>
            <p style={{ textDecoration: "line-through", opacity: 0.6, fontSize: 15 }}>{it.said}</p>
          </div>
          <span className="mono">Mejor</span>
          {revealed ? (
            <>
              <span className="h-xl" style={{ fontSize: 38 }}>{it.better}</span>
              <p style={{ fontSize: 15 }}>{it.why}</p>
            </>
          ) : (
            <button
              onClick={() => setRevealed(true)}
              style={{ flex: "1 1 auto", minHeight: 140, border: "2px dashed rgba(28,28,28,0.35)", borderRadius: 22, background: "transparent", color: C.bg, fontSize: 15, padding: 16 }}
            >
              Dilo tú primero, en voz alta, como lo dirías bien.
              <br />
              <b>Toca para ver la respuesta</b>
            </button>
          )}
          <span className="spacer" />
          <span style={{ position: "absolute", right: 14, bottom: 12, opacity: revealed ? 1 : 0.9 }}>
            <Mascot color={C.periwinkle} size={60} rotate={-8} mood={revealed ? "smile" : "oh"} />
          </span>
        </div>
        {queue.slice(1, 3).map((n, i) => (
          <div key={n.id} className="card" style={{ background: PEEK[i], marginTop: -26, paddingTop: 36, borderRadius: "0 0 26px 26px", zIndex: 2 - i }}>
            <span className="row between">
              <span className="h-sm" style={{ fontSize: 20 }}>{done + 2 + i} · {n.better.length > 28 ? n.better.slice(0, 28) + "…" : n.better}</span>
              <span className="mono">{n.skill_name ?? n.category}</span>
            </span>
          </div>
        ))}
      </div>
      {revealed ? (
        <div className="cta-row">
          <Cta tone="dark" icon={null} disabled={busy} onClick={() => void answer("", { result: "again" })}>Otra vez</Cta>
          <Cta disabled={busy} icon="check" onClick={() => void answer("", { result: "good" })}>Me salió</Cta>
        </div>
      ) : (
        <Cta onClick={() => setRevealed(true)}>Ver la respuesta</Cta>
      )}
      <button
        className="mono muted"
        disabled={busy}
        style={{ background: "none", border: 0, textTransform: "none", fontSize: 13, padding: 6 }}
        onClick={() => void answer("/flag", { reason: "not_an_error" })}
      >
        ⚑ ¿Esto no era un error? Quítalo
      </button>
    </main>
  );
}
