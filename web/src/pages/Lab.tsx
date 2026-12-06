import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { ApiError, api, labCode, type Profile, type ProviderInfo } from "../api/client";
import { deviceLabel } from "../lib/audio";
import { LabSession } from "../lib/labSession";
import { loadTrial, newTrial, saveTrial, type Trial } from "../lib/trial";

interface ProvidersOut {
  providers: ProviderInfo[];
  prompt_version: string;
  max_minutes: number;
  code_required: boolean;
}

const PROFILE_KEY = "ingleis.profile";
const DEFAULT_PROFILE: Profile = {
  level: "intermediate (B1)",
  role: "a software developer",
  goal: "speak more fluently in work meetings",
  opener: "their work this week",
};

export default function Lab() {
  const [info, setInfo] = useState<ProvidersOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [trial, setTrial] = useState<Trial | null>(loadTrial);
  const [profile, setProfile] = useState<Profile>(() => {
    try {
      return { ...DEFAULT_PROFILE, ...JSON.parse(localStorage.getItem(PROFILE_KEY) ?? "{}") };
    } catch {
      return DEFAULT_PROFILE;
    }
  });
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    api<ProvidersOut>("/v1/lab/providers")
      .then(setInfo)
      .catch((e) => setError(e instanceof ApiError ? e.code : "network"));
  }, []);

  const update = (t: Trial | null) => {
    saveTrial(t);
    setTrial(t);
  };

  if (error)
    return (
      <Shell>
        <p className="error">
          {error === "lab_code_not_configured"
            ? "Estás entrando por un túnel público y no hay LAB_ACCESS_CODE en el .env. Ponlo y reinicia la API para que nadie más gaste tu crédito."
            : `No pude hablar con la API (${error}).`}
        </p>
      </Shell>
    );
  if (!window.isSecureContext)
    return (
      <Shell>
        <h1>Falta HTTPS</h1>
        <div className="card mustard">
          <span className="label">{location.origin}</span>
          <p>El teléfono solo presta el micrófono a páginas con HTTPS. En tu computadora corre:</p>
          <p><code>docker compose --profile phone up</code></p>
          <p>y abre aquí la dirección https://….trycloudflare.com que aparece en la terminal.</p>
        </div>
      </Shell>
    );
  if (!info) return <Shell><p className="lead">Cargando…</p></Shell>;
  if (!info.code_required && /\.(trycloudflare\.com|ngrok-free\.app|ngrok\.io|loca\.lt)$/.test(location.hostname))
    return (
      <Shell>
        <p className="error">
          Estás entrando por un túnel público y no hay LAB_ACCESS_CODE en el .env. Ponlo y reinicia para que nadie
          más gaste tu crédito.
        </p>
      </Shell>
    );

  if (!trial)
    return (
      <Setup
        info={info}
        profile={profile}
        onStart={(p, minutes) => {
          localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
          setProfile(p);
          update(newTrial(info.providers, minutes));
        }}
      />
    );

  const current = trial.order.find((o) => o.label === active);
  if (current)
    return (
      <Run
        key={current.label}
        trial={trial}
        label={current.label}
        provider={current.provider}
        profile={profile}
        maxMinutes={Math.min(trial.minutes, info.max_minutes)}
        onSaved={(runId) => {
          update({ ...trial, done: { ...trial.done, [current.label]: runId } });
          setActive(null);
        }}
        onCancel={() => setActive(null)}
      />
    );

  const allDone = trial.order.every((o) => trial.done[o.label]);
  return (
    <Shell>
      <h1>{allDone ? "Listo. ¿Cuál era cuál?" : "Elige una voz"}</h1>
      <p className="lead">
        {allDone
          ? "Ya calificaste todas. Aquí está quién era quién."
          : "El orden es al azar y no sabes qué proveedor es cada letra. Usa audífonos y habla como en una junta normal."}
      </p>
      <div className="stack">
        {trial.order.map((o, i) => {
          const done = !!trial.done[o.label];
          const color = ["coral", "lavender", "aqua", "mustard"][i % 4];
          return (
            <button
              key={o.label}
              className={`card ${done ? "ink" : color} link`}
              style={{ textAlign: "left", width: "100%", border: done ? undefined : 0 }}
              disabled={done}
              onClick={() => setActive(o.label)}
            >
              <span className="label">{done ? "Calificada" : `${trial.minutes} min`}</span>
              <div className="row">
                <span className="title xl">Voz {o.label}</span>
                {!done && <span className="arrow">→</span>}
              </div>
              {allDone && (
                <p>
                  {o.provider.label} · <code>{o.provider.model}</code> · voz {o.provider.voice}
                </p>
              )}
            </button>
          );
        })}
      </div>
      {allDone && (
        <Link to="/results" className="btn" style={{ textAlign: "center" }}>
          Ver la tabla
        </Link>
      )}
      <button
        className="btn ghost"
        onClick={() => {
          if (allDone || confirm("¿Empezar una prueba nueva? Las voces ya calificadas quedan guardadas.")) update(null);
        }}
      >
        Nueva prueba
      </button>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="screen">
      <div className="topbar">
        <Link to="/fase0" className="back">← Laboratorio</Link>
        <span className="label">Prueba a ciegas</span>
      </div>
      {children}
    </main>
  );
}

const LEVELS = ["beginner (A2)", "intermediate (B1)", "upper intermediate (B2)", "advanced (C1)"];

function Setup({
  info,
  profile,
  onStart,
}: {
  info: ProvidersOut;
  profile: Profile;
  onStart: (p: Profile, minutes: number) => void;
}) {
  const [p, setP] = useState(profile);
  const [minutes, setMinutes] = useState(10);
  const [code, setCode] = useState(labCode.get());
  const fake = info.providers.length === 1 && info.providers[0].id === "fake";
  const set = (k: keyof Profile) => (e: React.ChangeEvent<HTMLInputElement>) => setP({ ...p, [k]: e.target.value });
  return (
    <Shell>
      <h1>Misma plática, tres voces</h1>
      <p className="lead">
        Todas reciben exactamente las mismas instrucciones ({info.prompt_version}). Cambia el perfil si quieres probar
        con otro trabajo: nada está hecho para una sola persona.
      </p>
      {fake && (
        <div className="card mustard">
          <span className="label">Sin llaves</span>
          <p>
            No hay llaves de OpenAI ni de Gemini en el servidor, así que solo está la voz falsa del navegador. Pon
            OPENAI_API_KEY y GEMINI_API_KEY en <code>.env</code> para la prueba real.
          </p>
        </div>
      )}
      <div className="card coral">
        <span className="label">Quién habla</span>
        <label className="field">
          <span className="label">Trabajo</span>
          <input value={p.role} onChange={set("role")} placeholder="a nurse, a sales manager…" />
        </label>
        <label className="field">
          <span className="label">Para qué</span>
          <input value={p.goal} onChange={set("goal")} />
        </label>
        <label className="field">
          <span className="label">Empezar hablando de</span>
          <input value={p.opener} onChange={set("opener")} />
        </label>
        <span className="label">Nivel</span>
        <div className="chips">
          {LEVELS.map((l) => (
            <button key={l} className={`chip ${p.level === l ? "on" : ""}`} onClick={() => setP({ ...p, level: l })}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="card aqua">
        <span className="label">Minutos por voz</span>
        <div className="chips">
          {[5, 10].map((m) => (
            <button key={m} className={`chip ${minutes === m ? "on" : ""}`} onClick={() => setMinutes(m)}>
              {m} min
            </button>
          ))}
        </div>
        <p className="hint">
          {info.providers.length} {info.providers.length === 1 ? "voz" : "voces"} × {minutes} min ≈ $
          {(info.providers.reduce((a, x) => a + x.price_per_min_usd, 0) * minutes).toFixed(2)} USD en total.
        </p>
      </div>
      {info.code_required && (
        <div className="card ink">
          <label className="field">
            <span className="label">Código del laboratorio</span>
            <input value={code} onChange={(e) => setCode(e.target.value)} type="password" />
          </label>
        </div>
      )}
      <button
        className="btn"
        onClick={() => {
          labCode.set(code);
          onStart(p, minutes);
        }}
      >
        Empezar
      </button>
    </Shell>
  );
}

function fmt(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function Run({
  trial,
  label,
  provider,
  profile,
  maxMinutes,
  onSaved,
  onCancel,
}: {
  trial: Trial;
  label: string;
  provider: ProviderInfo;
  profile: Profile;
  maxMinutes: number;
  onSaved: (runId: string) => void;
  onCancel: () => void;
}) {
  const session = useMemo(() => new LabSession(provider, profile, maxMinutes * 60_000), [provider, profile, maxMinutes]);
  const s = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [captions, setCaptions] = useState(false);

  useEffect(() => () => void session.dispose(), [session]);

  if (s.phase === "done")
    return <Rate trial={trial} label={label} provider={provider} session={session} onSaved={onSaved} />;

  const total = s.userMs + s.tutorMs || 1;
  const orbClass = s.phase === "connecting" ? "connecting" : s.speaker;
  return (
    <main className="screen room">
      <div className="topbar">
        <span className="brand">Voz {label}</span>
        <span className="label">
          {fmt(s.elapsedMs)} / {maxMinutes}:00
        </span>
      </div>
      {s.phase === "idle" || s.phase === "error" ? (
        <>
          <div className="card coral">
            <span className="label">Antes de empezar</span>
            <p>Ponte audífonos. Habla de tu trabajo como en una junta real; haz pausas para pensar como lo harías normalmente.</p>
            <p>Si la voz te quita la palabra mientras piensas, toca «Me cortó». Cuenta más que cualquier métrica.</p>
          </div>
          {s.error && (
            <p className="error">
              {s.error === "mic_denied" ? "Sin permiso de micrófono. Actívalo en los ajustes del navegador." : "No se pudo conectar con la voz. Revisa las llaves y vuelve a intentar."}
            </p>
          )}
          <button className="btn" onClick={() => void session.start()}>
            Conectar
          </button>
          <button className="btn ghost" onClick={onCancel}>
            Volver
          </button>
        </>
      ) : (
        <>
          <div className="orb-wrap">
            <div className={`orb ${orbClass}`} style={{ transform: `scale(${1 + s.level * 0.35})` }} />
          </div>
          {captions && (
            <div className="captions">
              {s.lines.slice(-6).map((l, i) => (
                <div key={i} className={`bubble ${l.who}`}>{l.text}</div>
              ))}
            </div>
          )}
          <div>
            <div className="talkbar">
              <div className="you" style={{ width: `${(s.userMs / total) * 100}%` }} />
              <div className="them" style={{ width: `${(s.tutorMs / total) * 100}%` }} />
            </div>
            <div className="legend" style={{ marginTop: 6 }}>
              <span>Tú {Math.round((s.userMs / total) * 100)}%</span>
              <span>Me cortó: {s.feltCutIns}</span>
            </div>
          </div>
          <div className="controls">
            <button className="btn light" onClick={() => session.feltCutIn()} disabled={s.phase !== "live"}>
              Me cortó
            </button>
            <button className="btn ghost" onClick={() => setCaptions(!captions)}>
              {captions ? "Sin texto" : "Subtítulos"}
            </button>
          </div>
          <button className="btn" onClick={() => void session.finish()} disabled={s.phase !== "live"}>
            {s.phase === "connecting" ? "Conectando…" : s.phase === "finishing" ? "Cerrando…" : "Terminar"}
          </button>
        </>
      )}
    </main>
  );
}

function Rate({
  trial,
  label,
  provider,
  session,
  onSaved,
}: {
  trial: Trial;
  label: string;
  provider: ProviderInfo;
  session: LabSession;
  onSaved: (runId: string) => void;
}) {
  const [naturalness, setNat] = useState(0);
  const [accent, setAccent] = useState(0);
  const [patience, setPatience] = useState(0);
  const [wouldUse, setWouldUse] = useState<boolean | null>(null);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const m = session.metrics();
  const ready = naturalness && accent && patience && wouldUse !== null;

  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      const r = await api<{ id: string }>("/v1/lab/runs", {
        method: "POST",
        json: {
          trial_id: trial.id,
          blind_label: label,
          provider: provider.id,
          model: provider.model,
          voice: provider.voice,
          device: deviceLabel().slice(0, 300),
          metrics: m,
          rating: { naturalness, accent, patience, would_use: wouldUse, notes },
          transcript: session.getSnapshot().lines,
        },
      });
      onSaved(r.id);
    } catch (e) {
      setErr(e instanceof ApiError ? e.code : "network");
      setSaving(false);
    }
  };

  const Scale = ({ value, set }: { value: number; set: (n: number) => void }) => (
    <div className="scale">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} className={value === n ? "on" : ""} onClick={() => set(n)}>
          {n}
        </button>
      ))}
    </div>
  );

  const med = m.response_ms.length ? [...m.response_ms].sort((a, b) => a - b)[Math.floor(m.response_ms.length / 2)] : null;
  return (
    <main className="screen">
      <div className="topbar">
        <span className="brand">Voz {label}</span>
        <span className="label">Califica</span>
      </div>
      <h1>¿Qué tal la voz {label}?</h1>
      <div className="card lavender">
        <span className="label">¿Suena a una persona? 1 robot · 5 humana</span>
        <Scale value={naturalness} set={setNat} />
        <span className="label">¿Inglés americano natural?</span>
        <Scale value={accent} set={setAccent} />
        <span className="label">¿Te dejó pensar sin cortarte?</span>
        <Scale value={patience} set={setPatience} />
        <span className="label">¿Practicarías con ella todos los días?</span>
        <div className="chips">
          <button className={`chip ${wouldUse === true ? "on" : ""}`} onClick={() => setWouldUse(true)}>Sí</button>
          <button className={`chip ${wouldUse === false ? "on" : ""}`} onClick={() => setWouldUse(false)}>No</button>
        </div>
        <label className="field">
          <span className="label">Notas (opcional)</span>
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </div>
      <div className="card ink">
        <span className="label">Lo que midió la app</span>
        <table>
          <tbody>
            <tr><td>Duración</td><td>{fmt(m.seconds * 1000)}</td></tr>
            <tr><td>Hablaste</td><td>{Math.round((m.user_speech_s / (m.user_speech_s + m.tutor_speech_s || 1)) * 100)}%</td></tr>
            <tr><td>Respuesta típica</td><td>{med !== null ? `${(med / 1000).toFixed(1)} s` : "—"}</td></tr>
            <tr><td>Entró en tus pausas</td><td>{m.cut_ins}</td></tr>
            <tr><td>Tocaste «Me cortó»</td><td>{m.felt_cut_ins}</td></tr>
          </tbody>
        </table>
      </div>
      {err && <p className="error">No se guardó ({err}). Intenta otra vez.</p>}
      <button className="btn" disabled={!ready || saving} onClick={() => void save()}>
        {saving ? "Guardando…" : "Guardar"}
      </button>
    </main>
  );
}
