import { Cta, Mascot, C } from "./ui";

/** Asked once, before anything else: the whole app is voice. */
export function MicGate({ state, onRequest }: { state: string; onRequest: () => void }) {
  const insecure = state === "unsupported" && !window.isSecureContext;
  return (
    <main className="screen">
      <span className="mono muted">Antes de hablar</span>
      <div className="card coral" style={{ flex: "1 1 auto", minHeight: 300, borderRadius: 30, padding: "24px 22px", justifyContent: "space-between" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h1 className="h-xl" style={{ fontSize: 54 }}>
            {state === "denied" ? "No te escucho" : insecure ? "Falta HTTPS" : "¿Me escuchas?"}
          </h1>
          <p style={{ fontSize: 15, maxWidth: 290 }}>
            {state === "denied"
              ? "El micrófono quedó bloqueado para este sitio. Actívalo y recarga."
              : insecure
                ? `Estás entrando por ${location.origin}. El teléfono solo presta el micrófono a páginas con HTTPS.`
                : state === "unsupported"
                  ? "Este navegador no da acceso al micrófono. Prueba con Safari o Chrome."
                  : "Aquí todo es de voz, así que necesito tu micrófono. Tu audio solo se usa para darte retroalimentación."}
          </p>
        </div>
        <span style={{ alignSelf: "flex-end", marginRight: -24, marginBottom: -26 }}>
          <Mascot color={C.aqua} size={170} rotate={-8} mood={state === "denied" ? "oh" : "smile"} />
        </span>
      </div>
      {insecure ? (
        <div className="card dashed">
          En tu computadora corre <code>docker compose --profile phone up</code> y abre en el teléfono la dirección
          https://….trycloudflare.com que sale en la terminal.
        </div>
      ) : state === "denied" ? (
        <div className="card dashed">
          iPhone: Ajustes › Safari › Micrófono › Permitir, o el botón «aA» de la barra. Chrome: el candado junto a la
          dirección › Micrófono › Permitir.
        </div>
      ) : (
        <>
          <div className="grid2">
            <div className="card surface">
              <span className="mono" style={{ color: C.mustard }}>01</span>
              <p>Toca «Permitir» cuando tu teléfono pregunte</p>
            </div>
            <div className="card surface">
              <span className="mono" style={{ color: C.aqua }}>02</span>
              <p>Con audífonos funciona mejor</p>
            </div>
          </div>
        </>
      )}
      {state !== "unsupported" && (
        <Cta tone="coral" icon="mic" onClick={state === "denied" ? () => location.reload() : onRequest}>
          {state === "denied" ? "Ya lo permití, recargar" : "Permitir micrófono"}
        </Cta>
      )}
    </main>
  );
}
