import { t } from "../lib/i18n";
import { Cta, Mascot, C } from "./ui";

/** Asked once, before anything else: the whole app is voice. */
export function MicGate({ state, onRequest }: { state: string; onRequest: () => void }) {
  const insecure = state === "unsupported" && !window.isSecureContext;
  return (
    <main className="screen">
      <span className="mono muted">{t("Antes de hablar", "Before you talk")}</span>
      <div className="card coral" style={{ flex: "1 1 auto", minHeight: 300, borderRadius: 30, padding: "24px 22px", justifyContent: "space-between" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h1 className="h-xl" style={{ fontSize: 54 }}>
            {state === "denied" ? t("No te escucho", "I can't hear you") : insecure ? t("Falta HTTPS", "HTTPS needed") : t("¿Me escuchas?", "Can you hear me?")}
          </h1>
          <p style={{ fontSize: 15, maxWidth: 290 }}>
            {state === "denied"
              ? t("El micrófono quedó bloqueado para este sitio. Actívalo y recarga.", "The microphone is blocked for this site. Turn it on and reload.")
              : insecure
                ? t(`Estás entrando por ${location.origin}. El teléfono solo presta el micrófono a páginas con HTTPS.`, `You opened ${location.origin}. Phones only share the microphone with HTTPS pages.`)
                : state === "unsupported"
                  ? t("Este navegador no da acceso al micrófono. Prueba con Safari o Chrome.", "This browser doesn't give access to the microphone. Try Safari or Chrome.")
                  : t("Aquí todo es de voz, así que necesito tu micrófono. Tu audio solo se usa para darte retroalimentación.", "Everything here is voice, so I need your microphone. Your audio is only used to give you feedback.")}
          </p>
        </div>
        <span style={{ alignSelf: "flex-end", marginRight: -24, marginBottom: -26 }}>
          <Mascot color={C.aqua} size={170} rotate={-8} mood={state === "denied" ? "oh" : "smile"} />
        </span>
      </div>
      {insecure ? (
        <div className="card dashed">
          {t("En tu computadora corre", "On your computer run")} <code>docker compose --profile phone up</code>{" "}
          {t("y abre en el teléfono la dirección https://….trycloudflare.com que sale en la terminal.", "and open the https://….trycloudflare.com address it prints on your phone.")}
        </div>
      ) : state === "denied" ? (
        <div className="card dashed">
          {t(
            "iPhone: Ajustes › Safari › Micrófono › Permitir, o el botón «aA» de la barra. Chrome: el candado junto a la dirección › Micrófono › Permitir.",
            "iPhone: Settings › Safari › Microphone › Allow, or the “aA” button in the address bar. Chrome: the lock next to the address › Microphone › Allow.",
          )}
        </div>
      ) : (
        <>
          <div className="grid2">
            <div className="card surface">
              <span className="mono" style={{ color: C.mustard }}>01</span>
              <p>{t("Toca «Permitir» cuando tu teléfono pregunte", "Tap “Allow” when your phone asks")}</p>
            </div>
            <div className="card surface">
              <span className="mono" style={{ color: C.aqua }}>02</span>
              <p>{t("Con audífonos funciona mejor", "Works best with headphones")}</p>
            </div>
          </div>
        </>
      )}
      {state !== "unsupported" && (
        <Cta tone="coral" icon="mic" onClick={state === "denied" ? () => location.reload() : onRequest}>
          {state === "denied" ? t("Ya lo permití, recargar", "I allowed it, reload") : t("Permitir micrófono", "Allow microphone")}
        </Cta>
      )}
    </main>
  );
}
