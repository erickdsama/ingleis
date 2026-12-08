/** Interface language. The app starts in Spanish and the profile switches it to English when the
 * evaluator measures B2 (or when the learner picks it in Perfil). Copy is written inline as
 * `t("español", "English")` so both versions sit next to each other and none can go missing.
 *
 * The API gets the same language in the X-UI-Lang header, for the labels it writes. */
import { useSyncExternalStore } from "react";

export type Lang = "es" | "en";
const KEY = "ingleis.lang";

let lang: Lang = localStorage.getItem(KEY) === "en" ? "en" : "es";
document.documentElement.lang = lang;
const listeners = new Set<() => void>();

export function getLang(): Lang {
  return lang;
}

export function setLang(next: Lang) {
  if (next === lang) return;
  lang = next;
  localStorage.setItem(KEY, next);
  document.documentElement.lang = next;
  listeners.forEach((f) => f());
}

/** Re-renders the caller when the language changes. */
export function useLang(): Lang {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => lang,
  );
}

export function t(es: string, en: string): string {
  return lang === "en" ? en : es;
}

/** BCP 47 tag for dates and numbers. */
export function locale(): string {
  return lang === "en" ? "en-US" : "es-MX";
}
