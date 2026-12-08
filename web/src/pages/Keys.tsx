import { useEffect, useState } from "react";
import { ApiError, api, type Setup } from "../api/client";
import { BottomNav, C, Cta, Mascot, Tag, TopTitle } from "../components/ui";
import { t } from "../lib/i18n";

type Key = Setup["keys"][number];

const errText = (code: string): string | undefined =>
  ({
    key_rejected: t("El proveedor dijo que esa llave no sirve. Revisa que la copiaste completa.", "The provider says that key doesn't work. Check you copied all of it."),
    key_invalid: t("Las llaves no llevan espacios.", "Keys have no spaces."),
  })[code];

function status(k: Key, freeMode = false) {
  if (k.source === "own") return { dot: C.aqua, label: `${t("Tuya", "Yours")} · ····${k.last4}` };
  if (k.source === "server") return { dot: C.periwinkle, label: t("Del servidor", "Server's") };
  if (k.broken) return { dot: C.coral, label: t("Vuelve a ponerla", "Add it again") };
  return { dot: C.coral, label: k.id === "gemini" || freeMode ? t("Opcional", "Optional") : t("Falta", "Missing") };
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
      setError(errText(code) ?? t("No se guardó. Intenta otra vez.", "It wasn't saved. Try again."));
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
      <TopTitle title={t("Tus llaves", "Your keys")} />
      <div className="card aqua" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono">{t("Tú pagas lo que usas", "You pay for what you use")}</span>
          <p style={{ fontSize: 14 }}>
            {setup?.server_keys
              ? t("Eres el dueño: si no pones una llave tuya, uso las del servidor.", "You're the owner: if you don't add your own key, I use the server's.")
              : t("Pon tus propias llaves. Se guardan cifradas y nadie más las ve. Uso típico: $20 a $40 al mes.", "Add your own keys. They're stored encrypted and nobody else sees them. Typical use: $20 to $40 a month.")}
          </p>
        </span>
        <Mascot color={C.mustard} size={60} mood="smile" />
      </div>
      {setup?.local && (setup.local.voice || setup.local.evaluation) && (
        <div className="card surface" style={{ gap: 6 }}>
          <div className="row between">
            <span className="h-sm">{t("Modo gratis", "Free mode")}</span>
            <Tag dot={C.aqua}>{setup.voice.id === "local" ? t("lo usas ahora", "in use") : t("disponible", "available")}</Tag>
          </div>
          <span className="muted" style={{ fontSize: 14 }}>
            {setup.local.voice && setup.local.evaluation
              ? t("Este servidor tiene sus propios modelos para la voz y la evaluación.", "This server has its own models for voice and evaluation.")
              : setup.local.voice
                ? t("Este servidor tiene sus propios modelos para la voz.", "This server has its own models for voice.")
                : t("Este servidor tiene sus propios modelos para la evaluación.", "This server has its own models for evaluation.")}{" "}
            {t("Puedes practicar sin llaves y no cuesta nada. Las llaves de abajo son opcionales y suenan más natural.", "You can practice without keys at no cost. The keys below are optional and sound more natural.")}
          </span>
        </div>
      )}
      {setup && !setup.voice_ready && (
        <p className="error">{t("Sin llave de voz no puedes practicar todavía. Empieza por OpenAI.", "Without a voice key you can't practice yet. Start with OpenAI.")}</p>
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
                ? t(" · la que usas ahora", " · the one you use now")
                : ""}
            </span>
            {editing ? (
              <>
                <label className="field" style={{ background: "#1f1f1f" }}>
                  <span className="mono muted">{t("Pega tu llave · empieza con", "Paste your key · starts with")} {k.hint}</span>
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
                  {busy ? t("Revisando…", "Checking…") : t("Guardar", "Save")}
                </Cta>
                <span className="row between">
                  <a href={k.url} target="_blank" rel="noreferrer" className="mono" style={{ color: C.aqua }}>{t("Sacar una llave →", "Get a key →")}</a>
                  {k.source === "own" && (
                    <button className="mono" onClick={() => void remove(k.id)} style={{ background: "none", border: 0, color: C.coral }}>{t("Quitar ×", "Remove ×")}</button>
                  )}
                </span>
              </>
            ) : (
              <button className="mono" onClick={() => toggle(k.id)} style={{ background: "none", border: 0, padding: 0, color: C.aqua, textAlign: "left" }}>
                {k.source === "own" ? t("Cambiar →", "Change →") : t("Poner la mía →", "Add mine →")}
              </button>
            )}
          </div>
        );
      })}
      <p className="lead" style={{ fontSize: 13 }}>{t("Antes de guardar, le pregunto al proveedor si la llave funciona. Solo se usa para tus sesiones.", "Before saving, I ask the provider whether the key works. It's only used for your sessions.")}</p>
      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
