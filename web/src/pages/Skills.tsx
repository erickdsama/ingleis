import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Skill } from "../api/client";
import { BottomNav, C, Mascot, Tag, TopTitle } from "../components/ui";
import { when } from "../lib/when";
import "../skills.css";

export const LEVEL = {
  practicing: { label: "Practicando", color: C.mustard, card: "mustard" },
  new: { label: "Nueva", color: C.periwinkle, card: "periwinkle" },
  mastered: { label: "Dominada", color: C.aqua, card: "aqua" },
} as const;

function sub(k: Skill): string {
  if (k.level === "practicing") {
    if (k.active_items > 0) return `${k.active_items} por repasar · última: ${when(k.last_seen_at)}`;
    return `vista ${k.samples} ${k.samples === 1 ? "vez" : "veces"} · última: ${when(k.last_seen_at)}`;
  }
  if (k.level === "new") return `la usaste una vez · ${when(k.last_seen_at)}`;
  return `${k.samples} ${k.samples === 1 ? "uso" : "usos"} sin errores pendientes`;
}

/** The whole skill map: what you master, what you're practicing and what just came up. */
export default function Skills() {
  const [skills, setSkills] = useState<Skill[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    api<Skill[]>("/v1/skills").then(setSkills).catch(() => setError(true));
  }, []);

  const by = (level: Skill["level"]) =>
    (skills ?? []).filter((k) => k.level === level).sort((a, b) => b.active_items - a.active_items || (a.score ?? 0) - (b.score ?? 0));
  const groups = (["practicing", "new", "mastered"] as const).map((l) => ({ level: l, items: by(l) }));
  const unseen = by("unseen").length;
  const empty = skills !== null && groups.every((g) => g.items.length === 0);

  return (
    <main className="screen">
      <TopTitle title="Tu mapa" />
      {error && <p className="error">No pude cargar tus habilidades.</p>}
      <div className="count-tiles">
        {groups.map((g) => (
          <div key={g.level} className={`card ${LEVEL[g.level].card}`}>
            <span className="big-num">{skills ? g.items.length : "–"}</span>
            <span className="mono">{g.level === "practicing" ? "Practicando" : g.level === "new" ? "Nuevas" : "Dominadas"}</span>
          </div>
        ))}
      </div>
      {empty && (
        <div className="card periwinkle" style={{ flexDirection: "row", alignItems: "flex-end" }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="mono">Todavía vacío</span>
            <span className="h-sm">Tu mapa se llena cuando platicas</span>
          </span>
          <Mascot color={C.aqua} size={70} mood="smile" />
        </div>
      )}
      {groups.map(
        (g) =>
          g.items.length > 0 && (
            <section key={g.level} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span className="section-label">{g.level === "practicing" ? "Practicando · toca para ver tus frases" : g.level === "new" ? "Nuevas" : "Dominadas"}</span>
              {g.items.map((k) => (
                <Link key={k.key} to={`/habilidades/${k.key}`} className="skill-row">
                  <span className="dot" style={{ background: LEVEL[g.level].color }} />
                  <span className="txt">
                    <span className="name">{k.name}</span>
                    <span className="sub">{sub(k)}</span>
                  </span>
                  <Tag dot={LEVEL[g.level].color}>{k.cefr}</Tag>
                </Link>
              ))}
            </section>
          ),
      )}
      {unseen > 0 && !empty && <span className="section-label">{unseen} todavía sin datos: salen cuando las uses</span>}
      <Link to="/tips" className="tip-row dark">
        <span>
          <span className="name">Gramática rápida</span>
          <span className="sub" style={{ display: "block" }}>Reglas de 1 minuto, sin tablas</span>
        </span>
        <span className="mono" style={{ color: C.mustard }}>Ver</span>
      </Link>
      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
