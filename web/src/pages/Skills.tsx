import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Skill } from "../api/client";
import { BottomNav, C, Mascot, Tag, TopTitle } from "../components/ui";
import { t } from "../lib/i18n";
import { when } from "../lib/when";
import "../skills.css";

export const LEVEL = {
  practicing: { get label() { return t("Practicando", "Practicing"); }, color: C.mustard, card: "mustard" },
  new: { get label() { return t("Nueva", "New"); }, color: C.periwinkle, card: "periwinkle" },
  mastered: { get label() { return t("Dominada", "Mastered"); }, color: C.aqua, card: "aqua" },
} as const;

function sub(k: Skill): string {
  const last = when(k.last_seen_at);
  if (k.level === "practicing") {
    if (k.active_items > 0) return t(`${k.active_items} por repasar · última: ${last}`, `${k.active_items} to review · last: ${last}`);
    return t(`vista ${k.samples} ${k.samples === 1 ? "vez" : "veces"} · última: ${last}`, `seen ${k.samples} ${k.samples === 1 ? "time" : "times"} · last: ${last}`);
  }
  if (k.level === "new") return t(`la usaste una vez · ${last}`, `you used it once · ${last}`);
  return t(`${k.samples} ${k.samples === 1 ? "uso" : "usos"} sin errores pendientes`, `${k.samples} ${k.samples === 1 ? "use" : "uses"} with no pending mistakes`);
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
      <TopTitle title={t("Tu mapa", "Your map")} />
      {error && <p className="error">{t("No pude cargar tus habilidades.", "I couldn't load your skills.")}</p>}
      <div className="count-tiles">
        {groups.map((g) => (
          <div key={g.level} className={`card ${LEVEL[g.level].card}`}>
            <span className="big-num">{skills ? g.items.length : "–"}</span>
            <span className="mono">{g.level === "practicing" ? t("Practicando", "Practicing") : g.level === "new" ? t("Nuevas", "New") : t("Dominadas", "Mastered")}</span>
          </div>
        ))}
      </div>
      {empty && (
        <div className="card periwinkle" style={{ flexDirection: "row", alignItems: "flex-end" }}>
          <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="mono">{t("Todavía vacío", "Still empty")}</span>
            <span className="h-sm">{t("Tu mapa se llena cuando platicas", "Your map fills up as you talk")}</span>
          </span>
          <Mascot color={C.aqua} size={70} mood="smile" />
        </div>
      )}
      {groups.map(
        (g) =>
          g.items.length > 0 && (
            <section key={g.level} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span className="section-label">{g.level === "practicing" ? t("Practicando · toca para ver tus frases", "Practicing · tap to see your sentences") : g.level === "new" ? t("Nuevas", "New") : t("Dominadas", "Mastered")}</span>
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
      {unseen > 0 && !empty && <span className="section-label">{t(`${unseen} todavía sin datos: salen cuando las uses`, `${unseen} with no data yet: they show up when you use them`)}</span>}
      <Link to="/tips" className="tip-row dark">
        <span>
          <span className="name">{t("Gramática rápida", "Quick grammar")}</span>
          <span className="sub" style={{ display: "block" }}>{t("Reglas de 1 minuto, sin tablas", "1-minute rules, no tables")}</span>
        </span>
        <span className="mono" style={{ color: C.mustard }}>{t("Ver", "See")}</span>
      </Link>
      <span className="spacer" />
      <BottomNav />
    </main>
  );
}
