import { Link } from "react-router-dom";
import type { PlanSlot, StudyPlan } from "../api/client";
import { t } from "../lib/i18n";
import { Round, C } from "./ui";

const SLOT_COLOR: Record<PlanSlot["status"], string> = { done: C.aqua, next: C.coral, pending: "#3a3a3a" };

export function Bar({ value, color = C.mustard, height = 8, track = "#3a3a3a" }: { value: number; color?: string; height?: number; track?: string }) {
  return (
    <span style={{ display: "block", height, borderRadius: height / 2, background: track, overflow: "hidden" }}>
      <span style={{ display: "block", height: "100%", width: `${Math.max(0, Math.min(100, value * 100))}%`, background: color, transition: "width .4s ease" }} />
    </span>
  );
}

export function SlotDots({ slots }: { slots: PlanSlot[] }) {
  return (
    <span style={{ display: "flex", gap: 6 }}>
      {slots.map((s, i) => (
        <span key={i} title={s.label} style={{ flex: s.mode === "check" ? 0.6 : 1, height: 10, borderRadius: 5, background: SLOT_COLOR[s.status] }} />
      ))}
    </span>
  );
}

/** Inicio: this week's sessions and the cycle goal, in one tap to the plan page. */
export function WeekCard({ plan }: { plan: StudyPlan }) {
  if (!plan.ready || !plan.cycle || !plan.week) return null;
  const { cycle, week } = plan;
  const pct = Math.round(cycle.goal.progress * 100);
  return (
    <Link to="/plan" className="card surface" style={{ gap: 12 }}>
      <span className="row between" style={{ alignItems: "flex-start" }}>
        <span style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
          <span className="mono" style={{ color: C.aqua }}>{t("Tu semana", "Your week")} · {week.index} {t("de", "of")} {cycle.weeks}</span>
          <span className="h-sm clamp2" style={{ fontSize: 22 }}>{t("Foco", "Focus")}: {week.focus_name ?? t("por definir", "to be decided")}</span>
        </span>
        <Round icon="arrow" size={36} tone="white" />
      </span>
      <SlotDots slots={week.slots} />
      <span className="row between">
        <span className="mono muted">{t("Meta", "Goal")} {cycle.start_level} → {cycle.target_level}</span>
        <span className="mono" style={{ color: C.mustard }}>{pct}%</span>
      </span>
      <Bar value={cycle.goal.progress} />
    </Link>
  );
}
