"""Copied spans: stretches of a model text that repeat a human text word for word.

A model word is copied when it lies inside a run of at least N consecutive words (lower case, letters and digits
only) that also occurs in one of the human texts given. Copied runs closer than GAP words are joined, so a
copied paragraph with a changed word or two counts as one span. Returns character ranges in UTF-16 units (the
offsets JavaScript uses) and the number of copied words.
"""
import re

N = 8
GAP = 3
TOK = re.compile(r"[^\W_]+(?:['’][^\W_]+)*")


def _words(t):
    return [(m.start(), m.end(), m.group(0).lower().replace("’", "'")) for m in TOK.finditer(t)]


def _u16(t):
    """Map code point offsets to UTF-16 offsets."""
    if t.isascii():
        return lambda i: i
    acc = [0]
    for ch in t:
        acc.append(acc[-1] + (2 if ord(ch) > 0xFFFF else 1))
    return lambda i: acc[i]


def copied_spans(model_text, human_texts, n=N, gap=GAP):
    mw = _words(model_text)
    if len(mw) < n:
        return [], 0
    grams = set()
    for h in human_texts:
        hw = [w for _, _, w in _words(h)]
        for i in range(len(hw) - n + 1):
            grams.add(tuple(hw[i:i + n]))
    if not grams:
        return [], 0
    toks = [w for _, _, w in mw]
    cov = [False] * len(mw)
    for i in range(len(toks) - n + 1):
        if tuple(toks[i:i + n]) in grams:
            for j in range(i, i + n):
                cov[j] = True
    # join runs separated by a short gap
    runs, i = [], 0
    while i < len(cov):
        if cov[i]:
            j = i
            while j < len(cov) and cov[j]:
                j += 1
            if runs and i - runs[-1][1] <= gap:
                runs[-1][1] = j
            else:
                runs.append([i, j])
            i = j
        else:
            i += 1
    u = _u16(model_text)
    spans = []
    for a, b in runs:
        s, e = mw[a][0], mw[b - 1][1]
        spans.append([u(s), u(e)])
    return spans, sum(b - a for a, b in runs)
