/** Quick grammar: 1-minute rules for the doubts Spanish speakers have most. Static content, so it
 * works offline and costs nothing. Each tip names the skills (api/app/skills.py keys) it explains,
 * so the review card and the skill screen can link to it and the tip can show your own slip. */

import { getLang } from "./i18n";

export type Example = { ok: boolean; text: string };
/** One drill card: a situation in the interface language, the words your answer must use, and a model answer. */
export type DrillCard = { situation: string; targets: string[]; answer: string };
export type Tip = {
  id: string;
  title: string;
  sub: string;
  cefr: string;
  color: "mustard" | "coral" | "aqua" | "periwinkle";
  skills: string[];
  /** Two boxes side by side: the core contrast. */
  pair: [{ t: string; s: string }, { t: string; s: string }];
  /** Optional extra rules under the pair, one line each. */
  rules?: string[];
  timeline?: boolean;
  examples: Example[];
  trap: string;
  /** Skill for a longer voice session on it. */
  drill: string;
  /** Short spoken answers, one per card (about 3 minutes in all). */
  cards: DrillCard[];
};

// **word** marks the bold part of an example or trap.
const TIPS_ES: Tip[] = [
  {
    id: "for-since",
    title: "For vs since",
    sub: "Cuánto tiempo o desde cuándo",
    cefr: "B1",
    color: "mustard",
    skills: ["present_perfect"],
    timeline: true,
    pair: [
      { t: "for", s: "cuánto tiempo" },
      { t: "since", s: "desde cuándo" },
    ],
    examples: [
      { ok: true, text: "I've worked here **for** three years." },
      { ok: true, text: "I've worked here **since** 2022." },
      { ok: false, text: "I work here since 2022." },
    ],
    trap: 'En español dices "trabajo aquí desde…". En inglés, con since y for va **have + worked**.',
    drill: "present_perfect",
    cards: [
      { situation: "Un cliente pregunta cuánto tiempo llevas usando Go. Empezaste en 2022.", targets: ["since", "have"], answer: "I've used Go since 2022." },
      { situation: "Tu jefe pregunta cuánto tiempo lleva caído el servidor. Lleva dos horas.", targets: ["for", "been"], answer: "It's been down for two hours." },
      { situation: "Alguien nuevo pregunta desde cuándo trabajas en el equipo. Desde marzo.", targets: ["since", "have"], answer: "I've worked on this team since March." },
      { situation: "En el standup: llevan tres días bloqueados por el otro equipo.", targets: ["for", "have been"], answer: "We've been blocked for three days." },
    ],
  },
  {
    id: "pasado-perfect",
    title: "I did vs I have done",
    sub: "¿Pasado simple o present perfect?",
    cefr: "B1",
    color: "coral",
    skills: ["past_simple", "present_perfect", "tense_consistency"],
    pair: [
      { t: "I did", s: "momento terminado: yesterday, in 2020, last week" },
      { t: "I have done", s: "sin fecha, o sigue hasta hoy: ever, already, yet" },
    ],
    examples: [
      { ok: true, text: "I **fixed** the bug yesterday." },
      { ok: true, text: "I**'ve fixed** three bugs this week." },
      { ok: false, text: "I have fixed the bug yesterday." },
    ],
    trap: "Si dices cuándo pasó (yesterday, last year, at 5), es **pasado simple**. Siempre.",
    drill: "present_perfect",
    cards: [
      { situation: "Cuenta qué hiciste ayer en el trabajo.", targets: ["yesterday"], answer: "Yesterday I fixed the login bug." },
      { situation: "Di cuántos tickets has cerrado esta semana. Van cinco.", targets: ["have closed", "this week"], answer: "I've closed five tickets this week." },
      { situation: "Te preguntan si ya terminaste el reporte. Sí, ya.", targets: ["have already"], answer: "Yes, I've already finished it." },
      { situation: "Cuenta cuándo empezaste en tu trabajo actual: en 2021.", targets: ["started", "in 2021"], answer: "I started here in 2021." },
    ],
  },
  {
    id: "articulos",
    title: "A, an o the?",
    sub: "Artículos en 3 reglas",
    cefr: "A2",
    color: "aqua",
    skills: ["articles"],
    pair: [
      { t: "a / an", s: "uno cualquiera, la primera vez" },
      { t: "the", s: "uno que ya sabemos cuál es" },
    ],
    rules: ["Profesiones llevan a/an: I'm **an** engineer.", "Cosas en general no llevan nada: **Life** is hard. I like **coffee**."],
    examples: [
      { ok: true, text: "I'm **a** developer." },
      { ok: true, text: "**The** meeting we had today was long." },
      { ok: false, text: "I am engineer." },
    ],
    trap: 'En español dices "soy ingeniero" y "la vida". En inglés es **an engineer** y **life**, al revés.',
    drill: "articles",
    cards: [
      { situation: "Preséntate: di a qué te dedicas.", targets: ["I am a"], answer: "I'm a software developer." },
      { situation: "Di que la reunión de hoy fue larga (la que ya conocen).", targets: ["the meeting"], answer: "The meeting today was long." },
      { situation: "Di que el café te ayuda a concentrarte (el café en general).", targets: ["coffee helps"], answer: "Coffee helps me focus." },
      { situation: "Di que encontraste un bug en el código.", targets: ["a bug", "the code"], answer: "I found a bug in the code." },
    ],
  },
  {
    id: "in-on-at",
    title: "In, on, at (tiempo)",
    sub: "In July, on Monday, at 5",
    cefr: "A2",
    color: "periwinkle",
    skills: ["prepositions"],
    pair: [
      { t: "in", s: "meses, años, partes del día" },
      { t: "on", s: "días y fechas" },
    ],
    rules: ["**at** para la hora exacta: at 5, at noon, at night.", "Del más grande al más chico: in → on → at."],
    examples: [
      { ok: true, text: "The release is **on** Monday **at** 10." },
      { ok: true, text: "I started **in** 2021, **in** the morning." },
      { ok: false, text: "We have a meeting in Monday." },
    ],
    trap: 'En español todo es "en". En inglés el día lleva **on**: on Monday, on May 3rd.',
    drill: "prepositions",
    cards: [
      { situation: "Di cuándo es la demo: el lunes a las 10.", targets: ["on monday", "at"], answer: "The demo is on Monday at 10." },
      { situation: "Di cuándo lanzaron el producto: en julio.", targets: ["in july"], answer: "We launched it in July." },
      { situation: "Di que trabajas mejor en la mañana.", targets: ["in the morning"], answer: "I work better in the morning." },
      { situation: "Di que la llamada es al mediodía del viernes.", targets: ["at noon", "on friday"], answer: "The call is at noon on Friday." },
    ],
  },
  {
    id: "make-do",
    title: "Make vs do",
    sub: "Make a decision, do a task",
    cefr: "B1",
    color: "mustard",
    skills: ["collocations", "word_choice"],
    pair: [
      { t: "make", s: "crear o producir algo" },
      { t: "do", s: "hacer una tarea o actividad" },
    ],
    rules: ["make: a decision, a mistake, a plan, a call, money.", "do: your job, a task, research, a favor, homework."],
    examples: [
      { ok: true, text: "We need to **make** a decision today." },
      { ok: true, text: "I'll **do** the code review after lunch." },
      { ok: false, text: "I did a mistake in the deploy." },
    ],
    trap: 'En español todo es "hacer". Un error se **make**: I made a mistake.',
    drill: "collocations",
    cards: [
      { situation: "Di que cometiste un error en el deploy.", targets: ["made a mistake"], answer: "I made a mistake in the deploy." },
      { situation: "Di que vas a hacer el code review después de comer.", targets: ["do the code review"], answer: "I'll do the code review after lunch." },
      { situation: "Di que hoy tienen que tomar una decisión.", targets: ["make a decision"], answer: "We need to make a decision today." },
      { situation: "Pídele un favor a un compañero.", targets: ["do me a favor"], answer: "Could you do me a favor?" },
    ],
  },
  {
    id: "will-going-to",
    title: "Will vs going to",
    sub: "Decidir ahora o ya tenías el plan",
    cefr: "A2",
    color: "coral",
    skills: ["future_forms"],
    pair: [
      { t: "will", s: "lo decides ahora, o prometes" },
      { t: "going to", s: "ya era tu plan" },
    ],
    examples: [
      { ok: true, text: "Don't worry, I**'ll** check it now." },
      { ok: true, text: "We**'re going to** migrate next sprint." },
      { ok: false, text: "Tomorrow I go to present the demo." },
    ],
    trap: 'No traduzcas "voy a" como **I go to**. Es **I\'m going to**, o simplemente **I\'ll**.',
    drill: "future_forms",
    cards: [
      { situation: "Ya tienen el plan: migrar la base de datos el próximo sprint.", targets: ["going to"], answer: "We're going to migrate the database next sprint." },
      { situation: "Alguien reporta un error ahora mismo. Ofrece revisarlo ya.", targets: ["i will"], answer: "I'll check it right now." },
      { situation: "Promete enviar el reporte antes del viernes.", targets: ["will send"], answer: "I'll send the report before Friday." },
      { situation: "Di qué vas a presentar mañana en la demo (ya lo tenías planeado).", targets: ["going to present"], answer: "Tomorrow I'm going to present the new dashboard." },
    ],
  },
];

/** English copy for the English interface: same examples and answers, the Spanish parts in English. */
type TipText = Pick<Tip, "sub" | "trap"> & { title?: string; pair: [string, string]; rules?: string[]; situations: string[] };
const EN: Record<string, TipText> = {
  "for-since": {
    sub: "How long, or since when",
    pair: ["how long", "since when"],
    trap: 'Spanish says "trabajo aquí desde…" (present). In English, for and since take **have + worked**.',
    situations: [
      "A client asks how long you've used Go. You started in 2022.",
      "Your boss asks how long the server has been down. Two hours.",
      "Someone new asks since when you've been on the team. Since March.",
      "At standup: you've been blocked by the other team for three days.",
    ],
  },
  "pasado-perfect": {
    sub: "Past simple or present perfect?",
    pair: ["finished moment: yesterday, in 2020, last week", "no date, or still true today: ever, already, yet"],
    trap: "If you say when it happened (yesterday, last year, at 5), it's **past simple**. Always.",
    situations: [
      "Say what you did at work yesterday.",
      "Say how many tickets you've closed this week. Five so far.",
      "They ask if you've finished the report. Yes, you have.",
      "Say when you started your current job: in 2021.",
    ],
  },
  articulos: {
    sub: "Articles in 3 rules",
    pair: ["any one, the first time", "one we both know"],
    rules: ["Jobs take a/an: I'm **an** engineer.", "Things in general take nothing: **Life** is hard. I like **coffee**."],
    trap: 'Spanish says "soy ingeniero" and "la vida". English is the other way round: **an engineer** and **life**.',
    situations: [
      "Introduce yourself: say what you do.",
      "Say that today's meeting (the one they know) was long.",
      "Say that coffee (in general) helps you focus.",
      "Say that you found a bug in the code.",
    ],
  },
  "in-on-at": {
    title: "In, on, at (time)",
    sub: "In July, on Monday, at 5",
    pair: ["months, years, parts of the day", "days and dates"],
    rules: ["**at** for the exact time: at 5, at noon, at night.", "From biggest to smallest: in → on → at."],
    trap: 'In Spanish it\'s all "en". In English a day takes **on**: on Monday, on May 3rd.',
    situations: [
      "Say when the demo is: Monday at 10.",
      "Say when you launched the product: in July.",
      "Say that you work better in the morning.",
      "Say that the call is at noon on Friday.",
    ],
  },
  "make-do": {
    sub: "Make a decision, do a task",
    pair: ["create or produce something", "carry out a task or activity"],
    rules: ["make: a decision, a mistake, a plan, a call, money.", "do: your job, a task, research, a favor, homework."],
    trap: 'Spanish uses "hacer" for both. A mistake is **made**: I made a mistake.',
    situations: [
      "Say that you made a mistake in the deploy.",
      "Say that you'll do the code review after lunch.",
      "Say that you need to make a decision today.",
      "Ask a teammate for a favor.",
    ],
  },
  "will-going-to": {
    sub: "Deciding now, or it was already the plan",
    pair: ["you decide now, or you promise", "it was already your plan"],
    trap: 'Don\'t translate "voy a" as **I go to**. It\'s **I\'m going to**, or just **I\'ll**.',
    situations: [
      "You already have the plan: migrate the database next sprint.",
      "Someone reports a bug right now. Offer to check it now.",
      "Promise to send the report before Friday.",
      "Say what you're presenting at tomorrow's demo (it was already planned).",
    ],
  },
};

const TIPS_EN: Tip[] = TIPS_ES.map((tip) => {
  const en = EN[tip.id];
  if (!en) return tip;
  return {
    ...tip,
    title: en.title ?? tip.title,
    sub: en.sub,
    trap: en.trap,
    pair: [
      { ...tip.pair[0], s: en.pair[0] },
      { ...tip.pair[1], s: en.pair[1] },
    ],
    rules: en.rules ?? tip.rules,
    cards: tip.cards.map((c, i) => ({ ...c, situation: en.situations[i] ?? c.situation })),
  };
});

/** All tips in the interface language. */
export function tips(): Tip[] {
  return getLang() === "en" ? TIPS_EN : TIPS_ES;
}

export function tipById(id: string): Tip | undefined {
  return tips().find((tip) => tip.id === id);
}

/** The first tip that explains a skill, if any. */
export function tipFor(skill: string | null | undefined): Tip | undefined {
  return skill ? tips().find((tip) => tip.skills.includes(skill)) : undefined;
}
