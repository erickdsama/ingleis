import { useEffect, useState } from "react";
import { ApiError, api, type NewsSources as Sources } from "../api/client";
import { BottomNav, C, Cta, Mascot, TopTitle } from "../components/ui";

/** Where "Noticias del día" comes from. Everyone starts with a few feeds suggested for their job
 * and topics; they can remove them, add suggestions, paste any site or RSS address, and turn the
 * general news (by topic) off. */
export default function NewsSources() {
  const [s, setS] = useState<Sources | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    api<Sources>("/v1/news/sources").then(setS).catch(() => setError("No pude cargar tus fuentes."));
  }, []);

  const run = async (key: string, f: () => Promise<Sources>) => {
    setBusy(key);
    setError(null);
    try {
      setS(await f());
      return true;
    } catch (e) {
      setError(e instanceof ApiError && e.detail ? e.detail : "No se guardó. Intenta otra vez.");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const add = (u: string) => run(u, () => api<Sources>("/v1/news/sources", { method: "POST", json: { url: u } }));
  const remove = (u: string) =>
    run(u, () => api<Sources>(`/v1/news/sources?url=${encodeURIComponent(u)}`, { method: "DELETE" }));
  const general = (on: boolean) => run("general", () => api<Sources>("/v1/news/sources", { method: "PATCH", json: { general: on } }));
  const paste = async () => {
    if (await add(url.trim())) setUrl("");
  };

  if (!s) return (
    <main className="screen">
      <TopTitle title="Tus noticias" />
      {error && <p className="error">{error}</p>}
      <BottomNav />
    </main>
  );

  const full = s.feeds.length >= s.max_feeds;
  const shown = more ? s.suggested : s.suggested.slice(0, 4);

  return (
    <main className="screen">
      <TopTitle title="Tus noticias" />
      <div className="card coral" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono">De dónde salen los titulares</span>
          <p style={{ fontSize: 14 }}>
            Primero salen los de tus fuentes. {s.custom ? "" : "Te puse unas para tu trabajo; cámbialas como quieras."}
          </p>
        </span>
        <Mascot color={C.mustard} size={56} mood="smile" />
      </div>

      <div className="card surface" style={{ gap: 4, paddingTop: 10, paddingBottom: 10 }}>
        <span className="mono muted">Tus fuentes · {s.feeds.length}</span>
        {s.feeds.length === 0 && <span className="muted" style={{ fontSize: 14, padding: "8px 0" }}>Ninguna todavía. Agrega una abajo.</span>}
        {s.feeds.map((f) => (
          <div key={f.url} className="list-row" style={{ gap: 10 }}>
            <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.title}</span>
              <span className="mono muted" style={{ fontSize: 10, textTransform: "none" }}>{f.site}</span>
            </span>
            <button className="mono" disabled={busy !== null} onClick={() => void remove(f.url)} aria-label={`Quitar ${f.title}`}
              style={{ background: "none", border: 0, color: C.coral, padding: "6px 0 6px 10px", whiteSpace: "nowrap", flexShrink: 0 }}>
              {busy === f.url ? "…" : "Quitar ×"}
            </button>
          </div>
        ))}
      </div>

      <div className="card surface" style={{ gap: 10 }}>
        <span className="mono muted">Agrega un sitio o feed RSS</span>
        <label className="field on-dark">
          <input
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && url.trim() && !full && void paste()}
            placeholder="blog.ejemplo.com o su dirección RSS"
          />
        </label>
        {error && <p className="error">{error}</p>}
        <Cta tone="white" icon="arrow" onClick={() => void paste()} disabled={busy !== null || url.trim().length < 4 || full}>
          {busy === url.trim() ? "Revisando…" : full ? `Máximo ${s.max_feeds} fuentes` : "Agregar"}
        </Cta>
        <span className="muted" style={{ fontSize: 13 }}>Si pegas la página de un blog, busco su feed solo. Debe estar en inglés.</span>
      </div>

      {s.suggested.length > 0 && (
        <div className="card surface" style={{ gap: 4, paddingTop: 10, paddingBottom: 10 }}>
          <span className="mono muted">Sugeridas para ti</span>
          {shown.map((f) => (
            <div key={f.url} className="list-row" style={{ gap: 10 }}>
              <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.title}</span>
                <span className="mono muted" style={{ fontSize: 10, textTransform: "none" }}>{f.site}</span>
              </span>
              <button className="mono" disabled={busy !== null || full} onClick={() => void add(f.url)} aria-label={`Agregar ${f.title}`}
                style={{ background: "none", border: 0, color: C.aqua, padding: "6px 0 6px 10px", whiteSpace: "nowrap", flexShrink: 0 }}>
                {busy === f.url ? "…" : "+ Agregar"}
              </button>
            </div>
          ))}
          {s.suggested.length > 4 && (
            <button className="mono" onClick={() => setMore(!more)} style={{ background: "none", border: 0, color: C.muted, padding: "10px 0 4px", textAlign: "left" }}>
              {more ? "Ver menos" : `Ver ${s.suggested.length - 4} más →`}
            </button>
          )}
        </div>
      )}

      <button className="card surface" onClick={() => void general(!s.general)} disabled={busy !== null}
        style={{ flexDirection: "row", alignItems: "center", gap: 12, textAlign: "left" }} aria-pressed={s.general}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span className="h-sm" style={{ fontSize: 18 }}>Noticias generales de tus temas</span>
          <span className="muted" style={{ fontSize: 13 }}>
            {s.general ? "Salen después de tus fuentes. Tócalo para ver solo tus fuentes." : "Apagadas: solo tus fuentes (si no traen nada, uso las generales)."}
          </span>
        </span>
        <span aria-hidden style={{ width: 46, height: 28, borderRadius: 14, background: s.general ? C.aqua : "#3a3a3a", position: "relative", flexShrink: 0, transition: "background .2s" }}>
          <span style={{ position: "absolute", top: 3, left: s.general ? 21 : 3, width: 22, height: 22, borderRadius: 11, background: "#fff", transition: "left .2s" }} />
        </span>
      </button>
      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
