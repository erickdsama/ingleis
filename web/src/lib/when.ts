const DAY = 86_400_000;

/** "hoy", "ayer", "mar" for this week, else "3 dic". */
export function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const days = Math.floor((start.getTime() - d.getTime()) / DAY) + 1;
  if (days <= 0) return "hoy";
  if (days === 1) return "ayer";
  if (days < 7) return d.toLocaleDateString("es", { weekday: "short" }).replace(".", "");
  return d.toLocaleDateString("es", { day: "numeric", month: "short" }).replace(".", "");
}
