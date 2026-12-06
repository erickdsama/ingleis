"""Compare what the learner said in review with the better sentence.

Word-level, forgiving: case, punctuation and common contractions are ignored ("I'm" = "I am"),
and the score is the share of target words found in order (longest common subsequence)."""

from __future__ import annotations

import re

CONTRACTIONS = {
    "i'm": "i am", "you're": "you are", "we're": "we are", "they're": "they are", "he's": "he is",
    "she's": "she is", "it's": "it is", "that's": "that is", "there's": "there is", "what's": "what is",
    "i've": "i have", "you've": "you have", "we've": "we have", "they've": "they have",
    "i'll": "i will", "you'll": "you will", "we'll": "we will", "they'll": "they will", "it'll": "it will",
    "i'd": "i would", "you'd": "you would", "we'd": "we would", "they'd": "they would",
    "don't": "do not", "doesn't": "does not", "didn't": "did not", "can't": "can not", "cannot": "can not",
    "won't": "will not", "isn't": "is not", "aren't": "are not", "wasn't": "was not", "weren't": "were not",
    "haven't": "have not", "hasn't": "has not", "hadn't": "had not", "wouldn't": "would not",
    "shouldn't": "should not", "couldn't": "could not", "let's": "let us",
}

PASS = 0.8


def words(text: str) -> list[str]:
    t = text.lower().replace("’", "'")
    out: list[str] = []
    for w in re.findall(r"[a-z0-9']+", t):
        w = w.strip("'")
        if not w:
            continue
        out.extend(CONTRACTIONS.get(w, w).split())
    return out


def compare(target: str, heard: str, said: str = "") -> dict:
    """{score 0..1, ok, words: [{w, hit, fix}]} with `words` in the target's own spelling, so the UI
    can mark which parts were missed. `fix` marks words that weren't in what the learner originally
    said: the correction itself. ok needs PASS of the sentence and every fix word."""
    shown = target.split()
    # Map each normalized target token back to the displayed word it came from.
    norm: list[tuple[str, int]] = []
    for i, w in enumerate(shown):
        for n in words(w):
            norm.append((n, i))
    h = words(heard)
    t = [n for n, _ in norm]
    # LCS table
    dp = [[0] * (len(h) + 1) for _ in range(len(t) + 1)]
    for i in range(len(t) - 1, -1, -1):
        for j in range(len(h) - 1, -1, -1):
            dp[i][j] = dp[i + 1][j + 1] + 1 if t[i] == h[j] else max(dp[i + 1][j], dp[i][j + 1])
    hit = [False] * len(t)
    i = j = 0
    while i < len(t) and j < len(h):
        if t[i] == h[j]:
            hit[i] = True
            i += 1
            j += 1
        elif dp[i + 1][j] >= dp[i][j + 1]:
            i += 1
        else:
            j += 1
    score = (sum(hit) / len(t)) if t else 0.0
    left = words(said)
    fix = []
    for n in t:
        if n in left:
            left.remove(n)
            fix.append(False)
        else:
            fix.append(bool(said))
    shown_hit = [True] * len(shown)
    shown_fix = [False] * len(shown)
    for k, (_, idx) in enumerate(norm):
        if not hit[k]:
            shown_hit[idx] = False
        if fix[k]:
            shown_fix[idx] = True
    ok = score >= PASS and all(h for h, f in zip(hit, fix) if f)
    return {
        "score": round(score, 2),
        "ok": ok,
        "words": [{"w": w, "hit": shown_hit[i], "fix": shown_fix[i]} for i, w in enumerate(shown)],
    }
