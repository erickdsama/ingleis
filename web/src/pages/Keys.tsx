import { useEffect, useState } from "react";
import { api, type Usage } from "../api/client";
import { BottomNav, C, Mascot, Tag, TopTitle } from "../components/ui";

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
      <TopTitle title="Tus llaves" />
      <div className="card aqua" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono">Código abierto · tú pagas las APIs</span>
          <p style={{ fontSize: 14 }}>Las llaves viven en tu servidor, nunca en el navegador. Uso típico: $20 a $40 al mes.</p>
        </span>
        <Mascot color={C.mustard} size={60} mood="smile" />
      </div>
      {setup?.keys.map((k) => (
        <div key={k.id} className="card surface" style={{ gap: 6 }}>
          <span className="row between">
            <span className="h-sm">{k.name}</span>
            <Tag dot={k.ok ? C.aqua : C.coral}>{k.ok ? "Conectada" : "Falta"}</Tag>
          </span>
          <span className="muted" style={{ fontSize: 14 }}>
            {k.use}
            {VOICE_OF[k.id] && setup.voice.id === VOICE_OF[k.id] ? " · la que usas ahora" : ""}
          </span>
          {!k.ok && (
            <code className="mono" style={{ background: "#1f1f1f", borderRadius: 12, padding: "10px 12px", textTransform: "none", fontSize: 12 }}>
              {k.env}=… en el archivo .env
            </code>
          )}
        </div>
      ))}
      {setup && setup.voice.id === "fake" && (
        <p className="lead">Sin llave de voz, tu compañero usa la voz del navegador para que pruebes el flujo.</p>
      )}
      {setup && (
        <div className="card mustard" style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span className="mono">Tope mensual</span>
            <span className="big-num" style={{ fontSize: 40 }}>${setup.monthly_budget_usd.toFixed(0)}</span>
          </span>
          <span style={{ fontSize: 13, flex: 1, textAlign: "right" }}>
            {usage ? `Llevas $${usage.month_usd.toFixed(2)}. ` : ""}Cerca del tope cambio a una voz más barata.
          </span>
        </div>
      )}
      <p className="lead" style={{ fontSize: 13 }}>Para cambiar una llave, edita el .env del servidor y reinicia con docker compose up -d.</p>
      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
