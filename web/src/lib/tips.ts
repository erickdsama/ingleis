/** Quick grammar: 1-minute rules for the doubts Spanish speakers have most. Static content, so it
 * works offline and costs nothing. Each tip names the skills (api/app/skills.py keys) it explains,
 * so the review card and the skill screen can link to it and the tip can show your own slip. */

export type Example = { ok: boolean; text: string };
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
  /** Skill to drill from the "Practicar" button. */
  drill: string;
};

// **word** marks the bold part of an example or trap.
export const TIPS: Tip[] = [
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
  },
];

export const TIP_BY_ID = Object.fromEntries(TIPS.map((t) => [t.id, t]));

/** The first tip that explains a skill, if any. */
export function tipFor(skill: string | null | undefined): Tip | undefined {
  return skill ? TIPS.find((t) => t.skills.includes(skill)) : undefined;
}
