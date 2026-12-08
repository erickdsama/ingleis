"""Pronunciation and shadowing feedback for one sentence, from the audio service's analysis.

How it works (free, all local):
- Words: the learner's recording is transcribed by Whisper *without* a prompt, so a word that
  didn't sound right comes out as what it sounded like ("tree" for "three") or with low
  confidence. Each word of the model sentence ends up good, unclear (heard, but Whisper wasn't
  sure) or missed (not heard, or heard as another word).
- Rhythm: the model voice's recording goes through the same analysis. We compare pace (how long
  the sentence took) and where each word starts relative to the whole sentence, plus pauses.
- Intonation: the pitch of each word (semitones from the speaker's own median, so men, women and
  the model voice compare fairly), correlated word by word with the model voice, plus whether
  the ending goes up or down like the model's.

It is a practice signal, not a lab-grade score: Whisper's confidence is a proxy for "a native
listener would understand this word", which is what matters for a learner."""

from __future__ import annotations

import math
from dataclasses import dataclass
from statistics import mean, median, pstdev
from typing import Any

from .i18n import tr
from .say_it import words as norm_words

UNCLEAR_BELOW = 0.45  # Whisper word probability under this: heard, but not clearly
# Short words that natural speech reduces ("gonna", "wanna", "kinda"): missing them counts half.
FUNCTION = {
    "a", "an", "the", "to", "of", "and", "or", "in", "on", "at", "for", "is", "are", "am", "be",
    "it", "i", "you", "we", "do", "does", "can", "will", "have", "has", "that", "this", "with", "as",
}
GOOD, UNCLEAR, MISSED = "good", "unclear", "missed"
RANK = {GOOD: 0, UNCLEAR: 1, MISSED: 2}


@dataclass
class Tok:
    t: str
    prob: float
    start: int
    end: int


def heard_tokens(analysis: dict[str, Any]) -> list[Tok]:
    out: list[Tok] = []
    for w in analysis.get("words") or []:
        for t in norm_words(str(w.get("text", ""))):
            out.append(Tok(t, float(w.get("prob") or 0.0), int(w.get("start_ms") or 0), int(w.get("end_ms") or 0)))
    return out


def align(a: list[str], b: list[str]) -> list[int | None]:
    """For each token of `a`, the index of the matching token in `b` (longest common subsequence)."""
    n, m = len(a), len(b)
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            dp[i][j] = dp[i + 1][j + 1] + 1 if a[i] == b[j] else max(dp[i + 1][j], dp[i][j + 1])
    out: list[int | None] = [None] * n
    i = j = 0
    while i < n and j < m:
        if a[i] == b[j]:
            out[i] = j
            i += 1
            j += 1
        elif dp[i + 1][j] >= dp[i][j + 1]:
            i += 1
        else:
            j += 1
    return out


def substitutions(match: list[int | None], m: int) -> dict[int, list[int]]:
    """Unmatched target tokens -> unmatched heard tokens in the same gap, in order: "three" heard
    as "tree". A target token with nothing in its gap stays without a substitute."""
    subs: dict[int, list[int]] = {}
    i, n = 0, len(match)
    prev_j = -1
    while i < n:
        if match[i] is not None:
            prev_j = match[i]  # type: ignore[assignment]
            i += 1
            continue
        k = i
        while k < n and match[k] is None:
            k += 1
        next_j = match[k] if k < n else m
        gap_t = list(range(i, k))
        gap_h = list(range(prev_j + 1, next_j))  # type: ignore[operator]
        if gap_h:
            # Spread the heard words over the missed ones, in order.
            for x, ti in enumerate(gap_t):
                lo = x * len(gap_h) // len(gap_t)
                hi = max(lo + 1, (x + 1) * len(gap_h) // len(gap_t))
                subs[ti] = gap_h[lo:hi]
        i = k
    return subs


def semitones(hz: list[float]) -> list[float | None]:
    """Hz -> semitones from the speaker's median voiced pitch (None when unvoiced)."""
    voiced = [h for h in hz if h > 0]
    if len(voiced) < 5:
        return [None] * len(hz)
    ref = median(voiced)
    return [12 * math.log2(h / ref) if h > 0 else None for h in hz]


def word_pitch(analysis: dict[str, Any], toks: list[Tok]) -> list[float | None]:
    st = semitones([float(x) for x in analysis.get("pitch_hz") or []])
    hop = int(analysis.get("hop_ms") or 10)
    out: list[float | None] = []
    for t in toks:
        vals = [v for v in st[t.start // hop : max(t.start // hop + 1, t.end // hop)] if v is not None]
        out.append(mean(vals) if len(vals) >= 2 else None)
    return out


def ending_slope(analysis: dict[str, Any], end_ms: int) -> float | None:
    """Pitch movement over the last voiced ~400 ms before end_ms (semitones; + rises, - falls)."""
    st = semitones([float(x) for x in analysis.get("pitch_hz") or []])
    hop = int(analysis.get("hop_ms") or 10)
    tail = [v for v in st[max(0, (end_ms - 600) // hop) : end_ms // hop + 1] if v is not None][-40:]
    if len(tail) < 8:
        return None
    third = len(tail) // 3
    return mean(tail[-third:]) - mean(tail[:third])


def pearson(x: list[float], y: list[float]) -> float | None:
    if len(x) < 4:
        return None
    sx, sy = pstdev(x), pstdev(y)
    if sx < 1e-6 or sy < 1e-6:
        return None
    mx, my = mean(x), mean(y)
    return sum((a - mx) * (b - my) for a, b in zip(x, y)) / (len(x) * sx * sy)


def assess(target: str, mine: dict[str, Any], model: dict[str, Any] | None = None) -> dict[str, Any]:
    shown = target.split()
    norm: list[tuple[str, int]] = [(n, i) for i, w in enumerate(shown) for n in norm_words(w)]
    t = [n for n, _ in norm]
    heard = heard_tokens(mine)
    match = align(t, [h.t for h in heard])
    subs = substitutions(match, len(heard))

    status: list[str] = []
    for k, j in enumerate(match):
        if j is None:
            status.append(MISSED)
        else:
            status.append(GOOD if heard[j].prob >= UNCLEAR_BELOW else UNCLEAR)

    # Word score: function words weigh half (natural speech reduces them).
    num = den = 0.0
    for k, s in enumerate(status):
        w = 0.5 if t[k] in FUNCTION else 1.0
        den += w
        num += w * {GOOD: 1.0, UNCLEAR: 0.5, MISSED: 0.0}[s]
    words_score = round(100 * num / den) if den else 0

    out_words = []
    weak: list[str] = []
    for i, w in enumerate(shown):
        ks = [k for k, (_, idx) in enumerate(norm) if idx == i]
        if not ks:
            out_words.append({"w": w, "status": GOOD, "heard": None, "prob": None})
            continue
        worst = max((status[k] for k in ks), key=lambda s: RANK[s])
        heard_as = " ".join(heard[j].t for k in ks for j in subs.get(k, []))
        probs = [heard[match[k]].prob for k in ks if match[k] is not None]  # type: ignore[index]
        out_words.append(
            {"w": w, "status": worst, "heard": heard_as or None, "prob": round(min(probs), 2) if probs else None}
        )
        content = any(t[k] not in FUNCTION for k in ks)
        if worst != GOOD and content:
            weak.append(w.strip(".,!?;:\"“”()").strip())

    res: dict[str, Any] = {
        "words": out_words,
        "weak": list(dict.fromkeys(x for x in weak if x)),
        "heard": " ".join(h.t for h in heard),
        "scores": {"words": words_score, "rhythm": None, "intonation": None},
        "pace": None,
        "tips": [],
    }
    tips: list[str] = res["tips"]
    if not heard:
        res["scores"]["overall"] = 0
        tips.append(tr("No te escuché. Acércate al micrófono y dila completa.", "I couldn't hear you. Get closer to the mic and say all of it."))
        return res

    if model:
        res.update(_compare_with_model(t, heard, match, mine, model, tips))
        res["scores"].update(res.pop("_scores"))

    if any(s == MISSED for s in status) and not tips:
        tips.append(tr("Las palabras en rojo no se entendieron. Tócalas para oír cómo suenan.", "The words in red didn't come through. Tap them to hear how they sound."))
    sc = res["scores"]
    parts = [(sc["words"], 2)] + [(sc[k], 1) for k in ("rhythm", "intonation") if sc[k] is not None]
    sc["overall"] = round(sum(v * w for v, w in parts) / sum(w for _, w in parts))
    res["tips"] = tips[:3]
    return res


def _compare_with_model(t, heard, match, mine, model, tips) -> dict[str, Any]:
    ref = heard_tokens(model)
    rmatch = align(t, [r.t for r in ref])
    both = [k for k in range(len(t)) if match[k] is not None and rmatch[k] is not None]
    scores: dict[str, Any] = {}
    out: dict[str, Any] = {}
    if len(both) >= 2:
        mt = [heard[match[k]] for k in both]
        rt = [ref[rmatch[k]] for k in both]
        my_span = max(1, mt[-1].end - mt[0].start)
        ref_span = max(1, rt[-1].end - rt[0].start)
        ratio = my_span / ref_span
        out["pace"] = {"you_ms": my_span, "model_ms": ref_span, "ratio": round(ratio, 2)}
        # Where each word starts, as a share of the sentence: same shape = same rhythm.
        drift = mean(abs((a.start - mt[0].start) / my_span - (b.start - rt[0].start) / ref_span) for a, b in zip(mt, rt))
        timing = max(0.0, 1 - drift * 5)
        pace = 1.0 if 0.8 <= ratio <= 1.25 else max(0.3, 1 - abs(math.log(ratio)) * 1.2)
        # Pauses: a stop where the model flows (> 400 ms against < 150 ms) breaks the phrase.
        breaks = []
        for x in range(len(both) - 1):
            mine_gap = mt[x + 1].start - mt[x].end
            ref_gap = rt[x + 1].start - rt[x].end
            if mine_gap > 400 and ref_gap < 150:
                breaks.append(x)
        flow = max(0.0, 1 - 0.25 * len(breaks))
        scores["rhythm"] = round(100 * (0.45 * timing + 0.35 * pace + 0.2 * flow))
        if ratio > 1.35:
            tips.append(tr(f"Vas {ratio:.1f} veces más lento que el modelo. Júntala más: dila de corrido, sin pausas.", f"You're {ratio:.1f}x slower than the model. Link it up: say it in one go, no pauses."))
        elif ratio < 0.7:
            tips.append(tr("Vas más rápido que el modelo. Bájale un poco y marca las palabras importantes.", "You're faster than the model. Slow down a bit and stress the key words."))
        if breaks:
            k = both[breaks[0]]
            tips.append(tr(f"Te detuviste después de “{t[k]}”. En inglés esa parte va pegada.", f"You stopped after “{t[k]}”. In English that part flows together."))

        mp, rp = word_pitch(mine, mt), word_pitch(model, rt)
        pairs = [(a, b) for a, b in zip(mp, rp) if a is not None and b is not None]
        r = pearson([a for a, _ in pairs], [b for _, b in pairs])
        if r is not None:
            inton = 20 + 80 * max(0.0, r)
            my_range = pstdev([a for a, _ in pairs])
            ref_range = pstdev([b for _, b in pairs])
            flat = ref_range > 1.0 and my_range < 0.5 * ref_range
            if flat:
                inton *= 0.85
                tips.append(tr("Tu voz suena plana. Sube y baja como el modelo: más arriba en la palabra importante.", "Your voice sounds flat. Go up and down like the model: higher on the key word."))
            ms, rs = ending_slope(mine, mt[-1].end), ending_slope(model, rt[-1].end)
            if ms is not None and rs is not None and abs(rs) > 1.0 and (ms > 0) != (rs > 0):
                inton *= 0.85
                tips.append(tr("El final va " + ("hacia arriba" if rs > 0 else "hacia abajo") + " en el modelo. Imítalo.", "The model's ending goes " + ("up" if rs > 0 else "down") + ". Copy it."))
            scores["intonation"] = round(inton)
    out["_scores"] = scores
    return out


def word_times(target: str, analysis: dict[str, Any]) -> list[list[int] | None]:
    """Where each displayed word of the target is in a recording ([start_ms, end_ms] or None), so
    the page can play one word of the model voice on its own."""
    shown = target.split()
    norm = [(n, i) for i, w in enumerate(shown) for n in norm_words(w)]
    toks = heard_tokens(analysis)
    match = align([n for n, _ in norm], [x.t for x in toks])
    out: list[list[int] | None] = [None] * len(shown)
    for k, (_, i) in enumerate(norm):
        j = match[k]
        if j is None:
            continue
        a, b = toks[j].start, toks[j].end
        out[i] = [min(out[i][0], a), max(out[i][1], b)] if out[i] else [a, b]
    return out
