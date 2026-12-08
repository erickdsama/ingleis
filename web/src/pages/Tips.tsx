import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Skill } from "../api/client";
import { BottomNav, TopTitle } from "../components/ui";
import { t } from "../lib/i18n";
import { tips, type Tip } from "../lib/tips";
import "../skills.css";

/** Quick grammar index: first the rules behind your own pending fixes, then the typical doubts. */
export default function Tips() {
  const [skills, setSkills] = useState<Skill[]>([]);
  useEffect(() => {
    api<Skill[]>("/v1/skills").then(setSkills).catch(() => undefined);
  }, []);
  const all = tips();
  const pending = (tp: Tip) => skills.filter((k) => tp.skills.includes(k.key)).reduce((a, k) => a + k.active_items, 0);
  const mine = all.filter((tp) => pending(tp) > 0).sort((a, b) => pending(b) - pending(a));
  const rest = all.filter((tp) => !mine.includes(tp));

  const row = (tp: Tip, colored: boolean, sub: string) => (
    <Link key={tp.id} to={`/tips/${tp.id}`} className={`tip-row ${colored ? "" : "dark"}`} style={colored ? { background: `var(--${tp.color})` } : undefined}>
      <span>
        <span className="name">{tp.title}</span>
        <span className="sub" style={{ display: "block" }}>{sub}</span>
      </span>
      <span className="mono">{tp.cefr}</span>
    </Link>
  );

  return (
    <main className="screen">
      <TopTitle title={t("Gramática rápida", "Quick grammar")} />
      <p className="lead" style={{ marginTop: -6 }}>{t("Reglas de 1 minuto. Nada de tablas que memorizar.", "1-minute rules. No tables to memorize.")}</p>
      {mine.length > 0 && (
        <>
          <span className="section-label">{t("De tus errores", "From your mistakes")}</span>
          {mine.map((tp) => row(tp, true, t(`${pending(tp)} por repasar`, `${pending(tp)} to review`)))}
        </>
      )}
      <span className="section-label">{t("Dudas típicas", "Common doubts")}</span>
      {rest.map((tp, i) => row(tp, i < 2 && mine.length < 2, tp.sub))}
      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
