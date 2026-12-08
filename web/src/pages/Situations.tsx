import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type PracticeSession } from "../api/client";
import { BottomNav, C, Round, TopTitle } from "../components/ui";
import { t } from "../lib/i18n";
import "../skills.css";

type Item = { id: string; title: string; who: string; minutes: number; kind?: string };
type Data = { role: string; personal: Item[]; writing: boolean; items: Item[]; saved: Item[]; community: Item[] };
const EMPTY: Data = { role: "", personal: [], writing: false, items: [], saved: [], community: [] };
const REPO = "https://github.com/erickdsama/ingleis";
const BG = [C.aqua, C.coral, C.mustard, C.periwinkle];

/** Work situations to role-play, worded for your job, or one you describe. */
export default function Situations() {
  const nav = useNavigate();
  const [data, setData] = useState<Data | null>(null);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [savedNote, setSavedNote] = useState(false);

  const load = () => api<Data>("/v1/situations").then((d) => setData({ ...EMPTY, ...d })).catch(() => setData(EMPTY));
  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    try {
      await api("/v1/templates/save", { method: "POST", json: { custom: custom.trim() } });
      setCustom("");
      setSavedNote(true);
      void load();
    } catch {
      /* keep the text so they can try again */
    }
  };

  const row = (it: Item, bg: string, dark: boolean) => (
    <button
      key={it.id}
      className="tip-row"
      disabled={busy !== null}
      onClick={() => void go(it.id, { situation: it.id }, it.minutes)}
      style={{ background: bg, color: dark ? C.white : C.bg, border: 0, textAlign: "left", opacity: busy && busy !== it.id ? 0.5 : 1 }}
    >
      <span>
        <span className="name">{it.title}</span>
        <span className="sub" style={{ display: "block", opacity: 0.8 }}>{busy === it.id ? t("Preparando…", "Getting ready…") : it.who}</span>
      </span>
      <span className="mono" style={{ flex: "none" }}>{it.minutes} min</span>
    </button>
  );

  const go = async (key: string, plan: Record<string, string>, minutes: number) => {
    setBusy(key);
    try {
      const s = await api<PracticeSession>("/v1/sessions", { method: "POST", json: { mode: "situation", planned_minutes: minutes, plan } });
      nav(`/sesion/${s.id}`);
    } catch {
      setBusy(null);
    }
  };

  return (
    <main className="screen">
      <TopTitle title={t("En el trabajo", "At work")} />
      {data?.role && <p className="lead" style={{ marginTop: -6 }}>{t("Pensadas para tu trabajo", "Made for your job")}: {data.role}.</p>}
      {data && (data.personal.length > 0 || data.writing) && (
        <span className="section-label">{t("Escritas para ti · con tus errores recientes", "Written for you · with your recent mistakes")}</span>
      )}
      {data?.writing && (
        <div className="card dashed" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <span className="dots"><i style={{ background: C.coral }} /><i style={{ background: C.mustard }} /><i style={{ background: C.aqua }} /></span>
          <span style={{ fontSize: 14 }}>{t("Estoy escribiendo situaciones para ti. Tardan un minuto; mientras, elige una de abajo.", "I'm writing situations for you. It takes a minute; meanwhile, pick one below.")}</span>
        </div>
      )}
      {data?.personal.map((it) => row(it, C.white, false))}
      {data && data.saved.length > 0 && <span className="section-label">{t("Guardadas · tuyas e importadas", "Saved · yours and imported")}</span>}
      {data?.saved.map((it) => row(it, C.white, false))}
      {data && data.community.length > 0 && <span className="section-label">{t("De la comunidad", "From the community")}</span>}
      {data?.community.map((it) => row(it, C.surface, true))}
      {data && (data.personal.length > 0 || data.saved.length > 0 || data.community.length > 0) && <span className="section-label">{t("Clásicas", "Classics")}</span>}
      {data?.items.map((it, k) => {
        const bg = k < BG.length ? BG[k] : C.surface;
        return row(it, bg, bg === C.surface || bg === C.periwinkle);
      })}
      <form
        className="card dashed"
        style={{ gap: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (custom.trim().length >= 8) void go("custom", { custom: custom.trim() }, 15);
        }}
      >
        <span className="mono">{t("O describe la tuya", "Or describe your own")}</span>
        <span className="row">
          <input
            value={custom}
            onChange={(e) => {
              setCustom(e.target.value);
              setSavedNote(false);
            }}
            maxLength={300}
            placeholder={t("Pedirle a mi jefe un aumento…", "Ask my boss for a raise…")}
            aria-label={t("Describe tu situación", "Describe your situation")}
            style={{ flex: 1, minWidth: 0, background: "transparent", border: 0, color: C.white, font: "15px var(--body)", outline: "none" }}
          />
          {custom.trim().length >= 8 && <Round icon="arrow" size={40} onClick={() => void go("custom", { custom: custom.trim() }, 15)} label={t("Empezar", "Start")} />}
        </span>
        <span style={{ fontSize: 12 }}>
          {savedNote
            ? t("Guardada arriba. Ya puedes repetirla o compartirla.", "Saved above. You can repeat it or share it now.")
            : t("Escríbela en español o inglés. Tu compañero hace el otro papel.", "Write it in English or Spanish. Your partner plays the other role.")}
        </span>
        {custom.trim().length >= 8 && (
          <button type="button" className="btn ghost" style={{ alignSelf: "flex-start", height: 36, padding: "0 14px", fontSize: 14 }} onClick={() => void save()}>
            {t("Guardar para repetirla o compartirla", "Save to repeat or share it")}
          </button>
        )}
      </form>
      <button type="button" className="btn ghost" onClick={() => setSheet(true)}>
        {t("Compartir o importar una situación", "Share or import a situation")}
      </button>
      {sheet && data && <ShareSheet data={data} onClose={() => setSheet(false)} onChange={() => void load()} />}
      <span className="spacer" />
      <BottomNav />
    </main>
  );
}

type Template = { ingleis: string; title: string; who_es: string; minutes: number; scenario: string; skills: string[] };

/** Share a situation as a small JSON file, or paste one someone sent you. */
function ShareSheet({ data, onClose, onChange }: { data: Data; onClose: () => void; onChange: () => void }) {
  const [tab, setTab] = useState<"share" | "import">(data.saved.length || data.personal.length ? "share" : "import");
  const [pick, setPick] = useState<Item | null>(null);
  const [file, setFile] = useState<Template | null>(null);
  const [copied, setCopied] = useState(false);
  const [paste, setPaste] = useState("");
  const [msg, setMsg] = useState("");
  const shareable = [...data.saved, ...data.personal, ...data.community];
  const text = file ? JSON.stringify(file, null, 2) : "";

  const choose = async (it: Item) => {
    setPick(it);
    setCopied(false);
    setFile(await api<Template>(`/v1/templates/export?source=${encodeURIComponent(it.id)}`).catch(() => null));
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text + "\n"], { type: "application/json" }));
    a.download = `${(file?.title || "situation").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "situation"}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const propose = `${REPO}/issues/new?${new URLSearchParams({ title: `Situación para la comunidad: ${file?.title ?? ""}`, body: "```json\n" + text + "\n```" })}`;
  const remove = async () => {
    if (!pick) return;
    await api(`/v1/templates/${encodeURIComponent(pick.id)}`, { method: "DELETE" }).catch(() => undefined);
    setPick(null);
    setFile(null);
    onChange();
  };
  const doImport = async (raw: string) => {
    setMsg("");
    try {
      const it = await api<Item>("/v1/templates/import", { method: "POST", json: { template: raw } });
      setMsg(t(`Listo: "${it.title}" está en Guardadas.`, `Done: "${it.title}" is in Saved.`));
      setPaste("");
      onChange();
    } catch (e) {
      const code = (e as { code?: string }).code;
      setMsg(code === "too_many_templates"
          ? t("Ya tienes 40 guardadas. Quita una primero.", "You already have 40 saved. Remove one first.")
          : t("Ese texto no es una situación de Ingleis. Pega el archivo completo.", "That text isn't an Ingleis situation. Paste the whole file."));
    }
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={t("Compartir o importar", "Share or import")} onClick={(e) => e.stopPropagation()}>
        <span className="sheet-handle" />
        <div className="focus-chips">
          <button className={`focus-chip${tab === "share" ? " on" : ""}`} style={chip(tab === "share")} onClick={() => setTab("share")}>{t("Compartir", "Share")}</button>
          <button className={`focus-chip${tab === "import" ? " on" : ""}`} style={chip(tab === "import")} onClick={() => setTab("import")}>{t("Importar", "Import")}</button>
        </div>
        {tab === "share" && !file && (
          <>
            <span style={{ fontSize: 14 }}>
              {t("Elige cuál. Se comparte como un archivo pequeño; tu puesto se cambia por {role} para que le sirva a cualquiera.", "Pick one. It's shared as a small file; your job title becomes {role} so it works for anyone.")}
            </span>
            {shareable.map((it) => (
              <button key={it.id} className="sheet-option" onClick={() => void choose(it)}>
                <span className="clamp1">{it.title}</span>
                <span className="mono" style={{ flex: "none", opacity: 0.6 }}>{it.kind === "import" ? t("importada", "imported") : it.id.startsWith("community:") ? t("comunidad", "community") : ""}</span>
              </button>
            ))}
            {shareable.length === 0 && <span style={{ fontSize: 14, opacity: 0.8 }}>{t("Aún no tienes ninguna. Escribe una abajo y toca Guardar.", "You don't have any yet. Write one below and tap Save.")}</span>}
          </>
        )}
        {tab === "share" && file && (
          <>
            <span className="name" style={{ fontWeight: 700 }}>{file.title}</span>
            <textarea readOnly value={text} rows={7} className="sheet-option" style={{ padding: 12, font: "12px var(--mono, monospace)", resize: "none" }} />
            <button className="btn" onClick={() => void copy()}>{copied ? t("Copiado", "Copied") : t("Copiar", "Copy")}</button>
            <button className="btn ghost" onClick={download}>{t("Descargar .json", "Download .json")}</button>
            {!pick?.id.startsWith("community:") && (
              <a className="btn ghost" href={propose} target="_blank" rel="noreferrer" style={{ textDecoration: "none", textAlign: "center" }}>
                {t("Proponerla para todos", "Propose it for everyone")}
              </a>
            )}
            {pick?.kind && (
              <button className="sheet-option" onClick={() => void remove()} style={{ justifyContent: "center", color: C.coral }}>
                {t("Quitar de Guardadas", "Remove from Saved")}
              </button>
            )}
            <button className="sheet-option" onClick={() => { setFile(null); setPick(null); }} style={{ justifyContent: "center" }}>
              {t("Elegir otra", "Pick another")}
            </button>
          </>
        )}
        {tab === "import" && (
          <>
            <span style={{ fontSize: 14 }}>{t("Pega el texto que te mandaron o abre el archivo .json.", "Paste the text you were sent or open the .json file.")}</span>
            <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={6} placeholder='{"ingleis": "ingleis.situation/1", …}' className="sheet-option" style={{ padding: 12, font: "13px var(--body)", resize: "none" }} />
            <button className="btn" disabled={paste.trim().length < 10} onClick={() => void doImport(paste)}>{t("Importar", "Import")}</button>
            <label className="btn ghost" style={{ textAlign: "center" }}>
              {t("Abrir archivo", "Open file")}
              <input type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(doImport); e.target.value = ""; }} />
            </label>
            {msg && <span style={{ fontSize: 14 }}>{msg}</span>}
          </>
        )}
      </div>
    </div>
  );
}

const chip = (on: boolean) => (on ? { background: C.coral, color: C.bg } : { background: "#1f1f1f", color: C.white });
