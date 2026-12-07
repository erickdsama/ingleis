import { useEffect, useState } from "react";
import { ApiError, api, type Setup } from "../api/client";
import { BottomNav, C, Cta, Mascot, Tag, TopTitle } from "../components/ui";

type Key = Setup["keys"][number];

const ERR: Record<string, string> = {
  key_rejected: "El proveedor dijo que esa llave no sirve. Revisa que la copiaste completa.",
  key_invalid: "Las llaves no llevan espacios.",
};

function status(k: Key, freeMode = false) {
  if (k.source === "own") return { dot: C.aqua, label: `Tuya · ····${k.last4}` };
  if (k.source === "server") return { dot: C.periwinkle, label: "Del servidor" };
  if (k.broken) return { dot: C.coral, label: "Vuelve a ponerla" };
  return { dot: C.coral, label: k.id === "gemini" || freeMode ? "Opcional" : "Falta" };
}

/** Each learner brings their own API keys, so nobody spends someone else's credit. They are
 * saved encrypted on the server and never come back to the browser (only the last 4). */
export default function Keys() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Setup>("/v1/setup").then(setSetup).catch(() => undefined);
  }, []);

  const toggle = (id: string) => {
    setOpen(open === id ? null : id);
    setValue("");
    setError(null);
  };

  const save = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      setSetup(await api<Setup>(`/v1/keys/${id}`, { method: "PUT", json: { key: value.trim() } }));
      setOpen(null);
      setValue("");
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "network";
      setError(ERR[code] ?? "No se guardó. Intenta otra vez.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setSetup(await api<Setup>(`/v1/keys/${id}`, { method: "DELETE" }));
    setOpen(null);
  };

  return (
    <main className="screen">
      <TopTitle title="Tus llaves" />
      <div className="card aqua" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono">Tú pagas lo que usas</span>
          <p style={{ fontSize: 14 }}>
            {setup?.server_keys
              ? "Eres el dueño: si no pones una llave tuya, uso las del servidor."
              : "Pon tus propias llaves. Se guardan cifradas y nadie más las ve. Uso típico: $20 a $40 al mes."}
          </p>
        </span>
        <Mascot color={C.mustard} size={60} mood="smile" />
      </div>
      {setup?.local && (setup.local.voice || setup.local.evaluation) && (
        <div className="card surface" style={{ gap: 6 }}>
          <div className="row between">
            <span className="h-sm">Modo gratis</span>
            <Tag dot={C.aqua}>{setup.voice.id === "local" ? "lo usas ahora" : "disponible"}</Tag>
          </div>
          <span className="muted" style={{ fontSize: 14 }}>
            Este servidor tiene sus propios modelos
            {setup.local.voice && setup.local.evaluation ? " para la voz y la evaluación" : setup.local.voice ? " para la voz" : " para la evaluación"}.
            Puedes practicar sin llaves y no cuesta nada. Las llaves de abajo son opcionales y suenan más natural.
          </span>
        </div>
      )}
      {setup && !setup.voice_ready && (
        <p className="error">Sin llave de voz no puedes practicar todavía. Empieza por OpenAI.</p>
      )}
      {setup?.keys.map((k) => {
        const free = k.id === "anthropic" ? !!setup.local?.evaluation : !!setup.local?.voice;
        const st = status(k, free);
        const editing = open === k.id;
        return (
          <div key={k.id} className="card surface" style={{ gap: 8 }}>
            <button className="row between" onClick={() => toggle(k.id)} style={{ background: "none", border: 0, padding: 0, color: "inherit", width: "100%" }}>
              <span className="h-sm">{k.name}</span>
              <Tag dot={st.dot}>{st.label}</Tag>
            </button>
            <span className="muted" style={{ fontSize: 14 }}>
              {k.use}
              {k.source !== "none" && setup.voice.id !== "none" && ((k.id === "openai" && ["gpt_live", "realtime_mini"].includes(setup.voice.id)) || (k.id === "gemini" && setup.voice.id === "gemini_live"))
                ? " · la que usas ahora"
                : ""}
            </span>
            {editing ? (
              <>
                <label className="field" style={{ background: "#1f1f1f" }}>
                  <span className="mono muted">Pega tu llave · empieza con {k.hint}</span>
                  <input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder={`${k.hint}…`}
                    autoFocus
                  />
                </label>
                {error && <p className="error">{error}</p>}
                <Cta tone="white" icon="check" onClick={() => void save(k.id)} disabled={busy || value.trim().length < 10}>
                  {busy ? "Revisando…" : "Guardar"}
                </Cta>
                <span className="row between">
                  <a href={k.url} target="_blank" rel="noreferrer" className="mono" style={{ color: C.aqua }}>Sacar una llave →</a>
                  {k.source === "own" && (
                    <button className="mono" onClick={() => void remove(k.id)} style={{ background: "none", border: 0, color: C.coral }}>Quitar ×</button>
                  )}
                </span>
              </>
            ) : (
              <button className="mono" onClick={() => toggle(k.id)} style={{ background: "none", border: 0, padding: 0, color: C.aqua, textAlign: "left" }}>
                {k.source === "own" ? "Cambiar →" : "Poner la mía →"}
              </button>
            )}
          </div>
        );
      })}
      <p className="lead" style={{ fontSize: 13 }}>Antes de guardar, le pregunto al proveedor si la llave funciona. Solo se usa para tus sesiones.</p>
      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
