import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Meeting } from "../api/client";
import { auth } from "../lib/auth";
import { BottomNav, Cta, Mascot, TopTitle, C } from "../components/ui";
import { t } from "../lib/i18n";

const MAX_MB = 300;

// Browsers leave file.type empty for some formats (often .m4a); the server only needs audio/ or video/.
const BY_EXT: Record<string, string> = { m4a: "audio/mp4", mp3: "audio/mpeg", wav: "audio/wav", aac: "audio/aac", ogg: "audio/ogg", webm: "audio/webm", flac: "audio/flac", mp4: "video/mp4", mov: "video/quicktime" };

function mimeOf(f: File) {
  if (f.type.startsWith("audio/") || f.type.startsWith("video/")) return f.type;
  return BY_EXT[f.name.split(".").pop()?.toLowerCase() ?? ""] ?? "audio/mp4";
}

/** Streams the file with progress (fetch can't report upload progress). */
function send(file: File, title: string, onProgress: (p: number) => void): Promise<Meeting> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", `/v1/meetings?title=${encodeURIComponent(title)}`);
    x.setRequestHeader("Authorization", `Bearer ${auth.token() ?? ""}`);
    x.setRequestHeader("Content-Type", mimeOf(file));
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => {
      if (x.status === 201) return resolve(JSON.parse(x.responseText) as Meeting);
      let code = `http_${x.status}`;
      try {
        code = JSON.parse(x.responseText)?.detail?.code ?? code;
      } catch {
        /* not json */
      }
      reject(new Error(code));
    };
    x.onerror = () => reject(new Error("network"));
    x.send(file);
  });
}

const errorText = (code: string): string | undefined =>
  ({
    too_large: t(`El archivo pesa más de ${MAX_MB} MB. Prueba solo el audio (m4a o mp3).`, `The file is over ${MAX_MB} MB. Try just the audio (m4a or mp3).`),
    not_audio: t("Ese archivo no es audio ni video.", "That file isn't audio or video."),
    network: t("Se cortó la conexión. Inténtalo otra vez.", "The connection dropped. Try again."),
  })[code];

/** Upload a recording of a real meeting: it is evaluated like a practice session, only your part. */
export default function MeetingUpload() {
  const nav = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pick = (f: File | undefined) => {
    if (!f) return;
    setError(f.size > MAX_MB * 1024 * 1024 ? errorText("too_large")! : null);
    setFile(f);
    setTitle(f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 80));
  };

  const go = async () => {
    if (!file) return;
    setError(null);
    setProgress(0);
    try {
      const m = await send(file, title.trim(), setProgress);
      nav(`/junta/${m.session_id}`);
    } catch (e) {
      setProgress(null);
      setError(errorText((e as Error).message) ?? t("No pude subir el archivo. Inténtalo otra vez.", "I couldn't upload the file. Try again."));
    }
  };

  const busy = progress !== null;
  return (
    <main className="screen">
      <TopTitle title={t("Tu junta real", "Your real meeting")} />
      <div className="card periwinkle" style={{ flexDirection: "row", alignItems: "center" }}>
        <span className="grow" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="mono">{t("Lo que dijiste de verdad", "What you really said")}</span>
          <span className="h-sm">{t("Sube una junta en inglés y te corrijo solo a ti", "Upload a meeting in English and I'll correct only you")}</span>
        </span>
        <Mascot color={C.mustard} size={60} rotate={-8} mood="wow" />
      </div>

      <div className="card surface" style={{ gap: 8 }}>
        {[
          t("Sube el audio o video (Zoom, Meet, Teams; hasta 2 h).", "Upload the audio or video (Zoom, Meet, Teams; up to 2 h)."),
          t("Escucha cada voz y elige la tuya.", "Listen to each voice and pick yours."),
          t("Tus arreglos van al repaso, como en una práctica.", "Your fixes go to review, like after practice."),
        ].map((line, i) => (
          <span key={line} className="row" style={{ alignItems: "flex-start" }}>
            <span className="mono" style={{ width: 26, height: 26, borderRadius: 13, flex: "none", display: "flex", alignItems: "center", justifyContent: "center", background: [C.coral, C.aqua, C.mustard][i], color: C.bg }}>{i + 1}</span>
            <span style={{ flex: 1, fontSize: 14, lineHeight: 1.3 }}>{line}</span>
          </span>
        ))}
      </div>

      <details className="card aqua">
        <summary className="mono" style={{ cursor: "pointer" }}>{t("Privacidad de los demás", "Other people's privacy")}</summary>
        <p style={{ fontSize: 14, lineHeight: 1.45, paddingTop: 6 }}>
          {t(
            "Graba solo si los demás están de acuerdo. Todo se transcribe en tu propio servidor. La grabación se borra en cuanto eliges tu voz (o a las 24 h). Al evaluador solo le llegan tus frases y, antes de cada una, un pedacito de lo que te dijeron.",
            "Only record if everyone agrees. Everything is transcribed on your own server. The recording is deleted as soon as you pick your voice (or after 24 h). The evaluator only gets your lines and, before each one, a short bit of what was said to you.",
          )}
        </p>
      </details>

      {file && (
        <label className="field">
          <span className="mono muted">{t("Nombre de la junta", "Meeting name")}</span>
          <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} disabled={busy} />
        </label>
      )}
      {error && <p className="error">{error}</p>}
      <span className="spacer" />
      <div className="sticky-cta">
      <input ref={input} type="file" accept="audio/*,video/*,.m4a,.mp3,.mp4,.mov,.wav,.webm,.ogg" hidden onChange={(e) => pick(e.target.files?.[0])} />
      {busy ? (
        <div className="card surface" style={{ gap: 10 }}>
          <span className="row between">
            <span className="mono">{t("Subiendo", "Uploading")}</span>
            <span className="mono">{Math.round((progress ?? 0) * 100)}%</span>
          </span>
          <span style={{ height: 8, borderRadius: 4, background: "#3a3a3a", overflow: "hidden" }}>
            <span style={{ display: "block", height: "100%", width: `${(progress ?? 0) * 100}%`, background: C.mustard, transition: "width 300ms" }} />
          </span>
        </div>
      ) : file && !error ? (
        <div className="cta-row">
          <Cta tone="dark" icon={null} onClick={() => input.current?.click()}>{t("Cambiar", "Change")}</Cta>
          <Cta tone="white" icon="arrow" onClick={() => void go()}>{t("Subir", "Upload")}</Cta>
        </div>
      ) : (
        <Cta tone="white" icon="plus" onClick={() => input.current?.click()}>{t("Elegir archivo", "Choose file")}</Cta>
      )}
      </div>
      <BottomNav />
    </main>
  );
}
