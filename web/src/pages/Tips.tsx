import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Skill } from "../api/client";
import { BottomNav, TopTitle } from "../components/ui";
import { TIPS, type Tip } from "../lib/tips";
import "../skills.css";

/** Quick grammar index: first the rules behind your own pending fixes, then the typical doubts. */
export default function Tips() {
  const [skills, setSkills] = useState<Skill[]>([]);
  useEffect(() => {
    api<Skill[]>("/v1/skills").then(setSkills).catch(() => undefined);
  }, []);
  const pending = (t: Tip) => skills.filter((k) => t.skills.includes(k.key)).reduce((a, k) => a + k.active_items, 0);
  const mine = TIPS.filter((t) => pending(t) > 0).sort((a, b) => pending(b) - pending(a));
  const rest = TIPS.filter((t) => !mine.includes(t));

  const row = (t: Tip, colored: boolean, sub: string) => (
    <Link key={t.id} to={`/tips/${t.id}`} className={`tip-row ${colored ? "" : "dark"}`} style={colored ? { background: `var(--${t.color})` } : undefined}>
      <span>
        <span className="name">{t.title}</span>
        <span className="sub" style={{ display: "block" }}>{sub}</span>
      </span>
      <span className="mono">{t.cefr}</span>
    </Link>
  );

  return (
    <main className="screen">
      <TopTitle title="Gramática rápida" />
      <p className="lead" style={{ marginTop: -6 }}>Reglas de 1 minuto. Nada de tablas que memorizar.</p>
      {mine.length > 0 && (
        <>
          <span className="section-label">De tus errores</span>
          {mine.map((t) => row(t, true, `${pending(t)} por repasar`))}
        </>
      )}
      <span className="section-label">Dudas típicas</span>
      {rest.map((t, i) => row(t, i < 2 && mine.length < 2, t.sub))}
      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
