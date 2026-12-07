import { useEffect, useState } from "react";
import { api, type Usage } from "../api/client";
import { BottomNav, C, Mascot, Tag, TopTitle } from "../components/ui";
import { t } from "../lib/i18n";

type Setup = {
  keys: { id: string; name: string; env: string; use: string; ok: boolean }[];
  voice: { id: string; label: string };
  monthly_budget_usd: number;
};

const VOICE_OF: Record<string, string> = { openai: "gpt_live", gemini: "gemini_live" };

/** Which API keys this server has. Ingleis is self-hosted: keys live in the server's .env and
 * never pass through the browser, so this screen shows status and how to add one. */
export default function Keys() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  useEffect(() => {
    api<Setup>("/v1/setup").then(setSetup).catch(() => undefined);
    api<Usage>("/v1/usage").then(setUsage).catch(() => undefined);
  }, []);

  return (
    <main className="screen">
      <TopTitle title={t("Tus llaves", "Your keys")} />
      <div className="card aqua" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono">{t("Código abierto · tú pagas las APIs", "Open source · you pay for the APIs")}</span>
          <p style={{ fontSize: 14 }}>{t("Las llaves viven en tu servidor, nunca en el navegador. Uso típico: $20 a $40 al mes.", "Keys live on your server, never in the browser. Typical use: $20 to $40 a month.")}</p>
        </span>
        <Mascot color={C.mustard} size={60} mood="smile" />
      </div>
      {setup?.keys.map((k) => (
        <div key={k.id} className="card surface" style={{ gap: 6 }}>
          <span className="row between">
            <span className="h-sm">{k.name}</span>
            <Tag dot={k.ok ? C.aqua : C.coral}>{k.ok ? t("Conectada", "Connected") : t("Falta", "Missing")}</Tag>
          </span>
          <span className="muted" style={{ fontSize: 14 }}>
            {k.use}
            {VOICE_OF[k.id] && setup.voice.id === VOICE_OF[k.id] ? t(" · la que usas ahora", " · the one you use now") : ""}
          </span>
          {!k.ok && (
            <code className="mono" style={{ background: "#1f1f1f", borderRadius: 12, padding: "10px 12px", textTransform: "none", fontSize: 12 }}>
              {k.env}=… {t("en el archivo .env", "in the .env file")}
            </code>
          )}
        </div>
      ))}
      {setup && setup.voice.id === "fake" && (
        <p className="lead">{t("Sin llave de voz, tu compañero usa la voz del navegador para que pruebes el flujo.", "Without a voice key, your partner uses the browser's voice so you can try the flow.")}</p>
      )}
      {setup && (
        <div className="card mustard" style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span className="mono">{t("Tope mensual", "Monthly cap")}</span>
            <span className="big-num" style={{ fontSize: 40 }}>${setup.monthly_budget_usd.toFixed(0)}</span>
          </span>
          <span style={{ fontSize: 13, flex: 1, textAlign: "right" }}>
            {usage ? t(`Llevas $${usage.month_usd.toFixed(2)}. `, `So far $${usage.month_usd.toFixed(2)}. `) : ""}{t("Cerca del tope cambio a una voz más barata.", "Near the cap I switch to a cheaper voice.")}
          </span>
        </div>
      )}
      <p className="lead" style={{ fontSize: 13 }}>{t("Para cambiar una llave, edita el .env del servidor y reinicia con docker compose up -d.", "To change a key, edit the server's .env and restart with docker compose up -d.")}</p>
      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
