import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type PracticeSession } from "../api/client";
import { BottomNav, C, Round, TopTitle } from "../components/ui";
import { t } from "../lib/i18n";
import "../skills.css";

type Item = { id: string; title: string; who: string; minutes: number };
type Data = { role: string; personal: Item[]; writing: boolean; items: Item[] };
const BG = [C.aqua, C.coral, C.mustard, C.periwinkle];

/** Work situations to role-play, worded for your job, or one you describe. */
export default function Situations() {
  const nav = useNavigate();
  const [data, setData] = useState<Data | null>(null);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    api<Data>("/v1/situations").then(setData).catch(() => setData({ role: "", personal: [], writing: false, items: [] }));
  }, []);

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
      {data?.personal.map((it) => (
        <button
          key={it.id}
          className="tip-row"
          disabled={busy !== null}
          onClick={() => void go(it.id, { situation: it.id }, it.minutes)}
          style={{ background: C.white, color: C.bg, border: 0, textAlign: "left", opacity: busy && busy !== it.id ? 0.5 : 1 }}
        >
          <span>
            <span className="name">{it.title}</span>
            <span className="sub" style={{ display: "block", opacity: 0.8 }}>{busy === it.id ? t("Preparando…", "Getting ready…") : it.who}</span>
          </span>
          <span className="mono" style={{ flex: "none" }}>{it.minutes} min</span>
        </button>
      ))}
      {data && data.personal.length > 0 && <span className="section-label">{t("Clásicas", "Classics")}</span>}
      {data?.items.map((it, k) => {
        const bg = k < BG.length ? BG[k] : C.surface;
        const dark = bg === C.surface || bg === C.periwinkle;
        return (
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
            onChange={(e) => setCustom(e.target.value)}
            maxLength={300}
            placeholder={t("Pedirle a mi jefe un aumento…", "Ask my boss for a raise…")}
            aria-label={t("Describe tu situación", "Describe your situation")}
            style={{ flex: 1, minWidth: 0, background: "transparent", border: 0, color: C.white, font: "15px var(--body)", outline: "none" }}
          />
          {custom.trim().length >= 8 && <Round icon="arrow" size={40} onClick={() => void go("custom", { custom: custom.trim() }, 15)} label={t("Empezar", "Start")} />}
        </span>
        <span style={{ fontSize: 12 }}>{t("Escríbela en español o inglés. Tu compañero hace el otro papel.", "Write it in English or Spanish. Your partner plays the other role.")}</span>
      </form>
      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
