import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type UsageDetail } from "../api/client";
import { BottomNav, C, Round, Tag, TopTitle } from "../components/ui";
import { locale, t } from "../lib/i18n";

const monthName = (i: number) => new Date(2000, i, 1).toLocaleDateString(locale(), { month: "short" }).replace(".", "");
const paidBy = (who: string) => ({ own: t("tu llave", "your key"), server: t("el servidor", "the server"), none: t("sin llave", "no key") })[who] ?? who;

const usd = (n: number) => `$${n.toFixed(2)}`;

/** Gastos: what this learner's practice cost this month (list prices, estimated), by day and by
 * kind, who pays it, and the last months. The owner also sees every account. */
export default function Spending() {
  const [u, setU] = useState<UsageDetail | null>(null);
  const [day, setDay] = useState<number | null>(null);
  useEffect(() => {
    api<UsageDetail>("/v1/usage/detail").then(setU).catch(() => undefined);
  }, []);
  if (!u)
    return (
      <main className="screen">
        <TopTitle title={t("Gastos", "Spending")} />
        <BottomNav />
      </main>
    );

  const pct = u.budget_usd > 0 ? Math.min(100, (u.month_usd / u.budget_usd) * 100) : 0;
  const max = Math.max(0.01, ...u.days.map((d) => d.usd));
  const shown = day !== null ? u.days.find((d) => d.day === day) : null;
  const perSession = u.sessions ? u.month_usd / u.sessions : null;
  const month = monthName(new Date().getMonth());
  const voicePaid = u.paid_by.openai !== "none" ? u.paid_by.openai : u.paid_by.gemini;

  return (
    <main className="screen">
      <TopTitle title={t("Gastos", "Spending")} />
      <div className="card mustard" style={{ gap: 10 }}>
        <span className="row between">
          <span className="mono">{t("Este mes", "This month")} · {month}</span>
          {u.cheap && (
            <Tag light dot={C.coral}>
              {t("Modo ahorro", "Saving mode")}
            </Tag>
          )}
        </span>
        <span className="row between" style={{ alignItems: "baseline" }}>
          <span className="big-num">{usd(u.month_usd)}</span>
          {u.budget_usd > 0 && <span className="mono">{t("de", "of")} ${u.budget_usd.toFixed(0)}</span>}
        </span>
        {u.budget_usd > 0 && (
          <span style={{ height: 10, borderRadius: 5, background: "rgba(0,0,0,.18)", overflow: "hidden" }}>
            <span style={{ display: "block", height: "100%", width: `${pct}%`, background: C.bg, borderRadius: 5 }} />
          </span>
        )}
        <span style={{ fontSize: 13 }}>
          {u.cheap
            ? t("Ya casi llegas al tope: uso la voz y el análisis más baratos hasta el día 1.", "You're close to the cap: I use the cheapest voice and analysis until the 1st.")
            : u.budget_usd > 0
              ? t(`Desde $${u.cheap_from_usd.toFixed(0)} cambio a modo ahorro. Nunca te bloqueo.`, `From $${u.cheap_from_usd.toFixed(0)} I switch to saving mode. I never block you.`)
              : t("Sin tope mensual en este servidor.", "No monthly cap on this server.")}
        </span>
      </div>

      <div className="grid2">
        <div className="card aqua" style={{ gap: 4 }}>
          <span className="mono">{t("Voz", "Voice")}</span>
          <span className="h-md">{usd(u.voice_usd)}</span>
          <span style={{ fontSize: 13 }}>{Math.round(u.voice_minutes)} {t("min hablando", "min talking")}</span>
        </div>
        <div className="card periwinkle" style={{ gap: 4 }}>
          <span className="mono">{t("Correcciones", "Corrections")}</span>
          <span className="h-md">{usd(u.evaluation_usd)}</span>
          <span style={{ fontSize: 13 }}>{perSession !== null ? t(`~${usd(perSession)} por sesión`, `~${usd(perSession)} per session`) : t("Aún sin sesiones", "No sessions yet")}</span>
        </div>
      </div>

      <div className="card surface" style={{ gap: 10 }}>
        <span className="row between">
          <span className="mono muted">{t("Por día · toca una barra", "By day · tap a bar")}</span>
          <span className="mono" style={{ textTransform: "none" }}>
            {shown ? `${shown.day} ${month} · ${usd(shown.usd)}` : `${u.sessions} ${u.sessions === 1 ? t("sesión", "session") : t("sesiones", "sessions")}`}
          </span>
        </span>
        <div role="img" aria-label={t("Gasto por día este mes", "Spending per day this month")} style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 64 }}>
          {u.days.map((d) => (
            <button
              key={d.day}
              title={`${d.day} ${month}: ${usd(d.usd)}`}
              aria-label={`${d.day} ${month}: ${usd(d.usd)}`}
              onClick={() => setDay(day === d.day ? null : d.day)}
              style={{ flex: 1, height: "100%", display: "flex", alignItems: "flex-end", background: "none", border: 0, padding: 0, cursor: "pointer" }}
            >
              <span
                style={{
                  width: "100%",
                  height: d.usd > 0 ? `${Math.max(6, (d.usd / max) * 100)}%` : 2,
                  borderRadius: d.usd > 0 ? "4px 4px 0 0" : 1,
                  background: d.usd > 0 ? (day === d.day ? C.mustard : C.aqua) : "#3a3a3a",
                }}
              />
            </button>
          ))}
        </div>
      </div>

      <div className="card surface" style={{ paddingTop: 4, paddingBottom: 4 }}>
        <div className="list-row">
          <span>{t("La voz la paga", "Voice is paid by")}</span>
          <span className="mono" style={{ color: voicePaid === "none" ? C.coral : C.aqua }}>{paidBy(voicePaid)}</span>
        </div>
        <div className="list-row">
          <span>{t("Las correcciones", "Corrections")}</span>
          <span className="mono" style={{ color: u.paid_by.anthropic === "none" ? C.coral : C.aqua }}>{paidBy(u.paid_by.anthropic)}</span>
        </div>
        {u.previous.map((m) => (
          <div key={m.month} className="list-row">
            <span>
              {monthName(Number(m.month.slice(5)) - 1)} {m.month.slice(0, 4)}
            </span>
            <span className="mono muted">{usd(m.usd)}</span>
          </div>
        ))}
      </div>

      {u.accounts && (
        <div className="card surface" style={{ paddingTop: 12, paddingBottom: 4 }}>
          <span className="mono muted">{t("Todas las cuentas · este mes", "All accounts · this month")}</span>
          {u.accounts.map((a) => (
            <div key={a.email} className="list-row">
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{a.email}</span>
              <span className="row" style={{ gap: 8, flex: "none" }}>
                <Tag dot={a.server_keys ? C.periwinkle : a.own_keys ? C.aqua : C.coral}>
                  {a.server_keys ? t("Servidor", "Server") : a.own_keys ? t("Sus llaves", "Own keys") : t("Sin llaves", "No keys")}
                </Tag>
                <span className="mono">{usd(a.month_usd)}</span>
              </span>
            </div>
          ))}
        </div>
      )}

      <Link to="/perfil/llaves" className="card surface" style={{ flexDirection: "row", alignItems: "center" }}>
        <span className="grow h-sm" style={{ fontSize: 18 }}>
          {t("Tus llaves de API", "Your API keys")}
        </span>
        <Round icon="arrow" size={36} />
      </Link>
      <p className="lead" style={{ fontSize: 12 }}>
        {t("Estimado con precios de lista. El cobro real lo ves en la consola de cada proveedor.", "Estimated with list prices. See the real charge in each provider's console.")}
      </p>
      <BottomNav />
    </main>
  );
}
