"""Hand check: ten entries counted again by separate Python code, document by document.

uv run --with numpy python -I handcheck.py <docs.jsonl> <p1 dir> <pack en.json> <entries.tsv>

Two counts per entry and side of the estimate split:
  naive  a plain regular expression over the raw text (what a reader would grep for)
  hand   the CLI's counting rules (regex rules: the same pattern on text with code, URLs and paths masked) written again here from the description in docs/how-it-works.md and
         engine.ts, without its code: words, segments split by punctuation, lemma table of the pack, names
         (capitalized inside a segment, all caps) excluded, an occurrence inside a longer pack phrase is not counted
         for the shorter entry, the topic-word filter for single words; skeleton = function words and punctuation
         after a sentence start
Then hand is compared with the pipeline's per-document records (rec.*.bin), and the documents where they
differ are printed with context.
"""
import csv
import glob
import json
import re
import sys

import numpy as np

docs_path, p1, pack_path, entries_path = sys.argv[1:5]
L = r"[^\W\d_]"
WORD = re.compile(rf"{L}+(?:[-'’]{L}+)*")
pack = json.load(open(pack_path, encoding="utf-8"))
units = pack["units"]
forms = pack["forms"]
func = set(pack["func"])

CHECKS = [
    ("lex.word", "tapestry", r"\btapestr(?:y|ies)\b"),
    ("lex.word", "ultimately", r"\bultimately\b"),
    ("lex.phrase", "in conclusion", r"\bin conclusion\b"),
    ("lex.phrase", "a testament to", r"\ba testament to\b"),
    ("lex.phrase", "play a crucial role", r"\bplay(?:s|ed|ing)? a crucial role\b"),
    ("lex.phrase", "delve into", r"\bdelv(?:e|es|ed|ing) into\b"),
    ("lex.phrase", "it be important to", r"\bit(?: is|['’]s| was| be| being| been) important to\b"),
    ("tpl", "^ yet ,", r"\byet\s*,"),
    ("regex", "quote.curly", r"[“”„‘’]"),
    # the pattern of lab/patterns.json with {W} = one letter
    ("regex", "syn.triad.en", rf"(?<!{L}){L}+, {L}+(?: {L}+)?, (?:and|or) {L}+"),
]

csv.field_size_limit(1 << 30)
ids = {}
with open(entries_path, encoding="utf-8") as f:
    for r in csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE):
        if (r["rule"], r["key"]) in {(a, b) for a, b, _ in CHECKS}:
            ids[(r["rule"], r["key"])] = (int(r["id"]), r)
want = {v[0]: k for k, v in ids.items()}
pipe = {k: {} for k in ids}  # entry -> doc -> count used by the pipeline
for f in sorted(glob.glob(f"{p1}/rec.*.bin")):
    a = np.fromfile(f, dtype=np.int32).reshape(-1, 4)
    m = np.isin(a[:, 1], list(want))
    for doc, key, raw, cli in a[m]:
        e = want[int(key)]
        pipe[e][int(doc)] = int(cli) if e[0].startswith("lex") else int(raw)


def mask(t):
    """Code, URLs and paths blanked, as the CLI does before regex rules (cli/src/text.ts, mask)."""
    for rx in (r"(```|~~~)[\s\S]*?(?:\1|$)", r"`[^`\n]*`", r"https?://\S+|www\.\S+",
               r"(?<![^\W_/])(?:~|\.{1,2})?/(?:[\w.\-]+/)+[\w.\-]*"):
        t = re.sub(rx, lambda m: re.sub(r"[^\n]", "|", m.group(0)), t)
    return t


def key(s):
    return s.lower().replace("ё", "е").replace("’", "'")


def lemma(w):
    """The CLI's lemma (cli/src/text.ts lemmaOf): a word with an apostrophe stays itself unless it is a name."""
    k = key(w)
    lm = forms.get(k)
    return k if lm is None or (lm != "\0" and "'" in k) else lm


def is_name(s, j):
    up = any(c.isupper() for c in s) and not any(c.islower() or c.istitle() for c in s)
    return (len(s) > 1 and up) or (j > 0 and s[:1].isupper())


def segments(t):
    out, seg, prev = [], [], -1
    for m in WORD.finditer(t):
        if prev >= 0 and not re.fullmatch(r"[ \t]+", t[prev:m.start()]):
            out.append(seg)
            seg = []
        seg.append(m.group(0))
        prev = m.end()
    if seg:
        out.append(seg)
    return out


def lex_count(t, target):
    tw = target.split()
    n = len(tw)
    segs = segments(t)
    words = sum(len(s) for s in segs)
    c = 0
    for seg in segs:
        lem = ["\0" if is_name(w, j) else lemma(w) for j, w in enumerate(seg)]
        for i in range(len(seg) - n + 1):
            if lem[i:i + n] != tw:
                continue
            covered = any(" ".join(lem[j:j + m]) in units
                          for m in range(n + 1, 5) for j in range(max(0, i + n - m), i + 1) if j + m <= len(seg))
            c += not covered
    if n == 1 and c >= 3 and c / max(words, 1) * 1000 >= 6:
        return 0  # topic word filter
    return c


SKTOK = re.compile(rf"({L}+(?:[-'’]{L}+)*)|([,.:;!?()«»\"“”„\u2014\u2013]|(?<=\s)-(?=\s))|(\n)")


def yet_count(t):
    c, first = 0, []
    for m in SKTOK.finditer(t):
        w, p, nl = m.groups()
        if (p and p in ".!?") or nl:
            first = []
            continue
        if len(first) < 2:
            first.append(key(w) if w else p)
            if first == ["yet", ","]:
                c += 1
    return c


naive = {k: {"M": 0, "H": 0} for k in ids}
hand = {k: {"M": 0, "H": 0} for k in ids}
diff = {k: [] for k in ids}
rxs = {(a, b): re.compile(p, re.I) for a, b, p in CHECKS}
with open(docs_path, encoding="utf-8") as f:
    for doc, line in enumerate(f):
        d = json.loads(line)
        if d["split"] != "est":
            continue
        t = d["text"]
        for e in ids:
            rule, k = e
            nv = len(rxs[e].findall(t))
            naive[e][d["side"]] += nv
            if not nv:
                h = 0
            elif rule.startswith("lex"):
                h = lex_count(t, k)
            elif rule == "tpl":
                h = yet_count(t)
            else:
                h = len(rxs[e].findall(mask(t)))
            hand[e][d["side"]] += h
            p = pipe[e].get(doc, 0)
            if h != p:
                diff[e].append((doc, h, p, t))

print(f"{'entry':32} {'side':4} {'naive':>7} {'hand':>7} {'table':>7}   docs where hand != pipeline")
for e, (i, r) in ids.items():
    for side, col in (("M", "M_occ"), ("H", "H_occ")):
        print(f"{e[0] + ' ' + e[1]:32} {side:4} {naive[e][side]:7d} {hand[e][side]:7d} {r[col]:>7}   {len(diff[e]) if side == 'M' else ''}")
for e, xs in diff.items():
    for doc, h, p, t in xs[:3]:
        m = rxs[e].search(t)
        s = t[max(0, m.start() - 60): m.end() + 60] if m else t[:120]
        print(f"\n{e} doc {doc}: hand {h}, pipeline {p}\n    ...{s}...")
