"""Builds the English pack in the levels format (version 2) from a pack of candidates and a table of levels.

    python pack_levels.py --candidates <old en.json> --levels <levels_en.tsv> --out ../packs/en.json
    python pack_levels.py --candidates <old en.json> --cut <cut_pack_cap_ub_noskel.tsv> --error-at 2.5 --warning-at 6 \\
        --out ../packs/en.json

The candidates are the words and phrases of a pack that build.py wrote (format 1): their word forms, human rates
and the ratio measured on the unmatched public corpora. The levels come from the paired re-measurement
(remeasure/, see README.md):

--levels   one line per entry: key, kind, score, level (error, warning or silent), with a header line naming the
           columns. Optional columns: rr (paired rate ratio), perM_H (human rate per million words), new (yes for
           entries mined from current models that the candidates lack; a line "# new" before a block marks the
           same). Entries of other kinds (regex rules, skeletons) are skipped: rules get their levels from
           rules_on_pairs.py, and the format has no skeletons.
--cut      a ranking from remeasure/report.py (cut_<ranking>.tsv: rank, key, score, cumulative findings per 1000
           human words). Entries up to the rank where human text reaches --error-at findings per 1000 words are
           errors, up to --warning-at warnings, the rest silent. This is the stand-in when no levels table exists.

What goes into the pack:
- units with level error or warning: n (words), perM_H, x (the ratio shown to the writer: the candidate ratio,
  capped at 2^score when the paired measurement caps it), lv (2 error, 1 warning) and fq (1 for a unit common in
  human text, which the CLI reports only where a document overuses it, as before).
- silent units only where they matter: a silent unit that contains a shorter error or warning unit stays as {"lv": 0},
  because the CLI matches the longest unit first and a longer silent match keeps the shorter one from firing. A
  silent unit that contains no firing unit changes nothing, so it is left out. The result is the same as keeping
  every candidate.
- word forms whose form or lemma occurs in a kept unit or in the rare-pair vocabulary (the rest change no lookup),
  and the rare-pair table of the candidates (the CLI uses it only with --pairs). Forms with an apostrophe are left
  out: the CLI reads a contraction as itself (textspec.keeps_form), while the candidates' table folds "don't" into
  "do" and "it's" into "its".
- no sentence skeletons, no function words, no regex rule statistics (rules_on_pairs.py adds those).

The paired test (--entries, the entries table of the re-measurement, entries_1b.tsv): a low score in the levels
table only says that the matched pairs do not contradict an entry. With --entries an entry keeps its level only
when the pairs show it directly: paired lower bound of the rate ratio at least --min-lb (2: twice as often as
people), found in at least --min-docs model documents, seen in at least --min-strata strata (corpus and type of
text) and more frequent on the model side in at least --strata-share of them. An error that fails drops to
warning, a warning that fails to silent. Entries of the "new" block (mined from current models, so the table has
no paired test for them) keep their level only when --new-check finds them, in the model texts of a corpus of
pairs, in every kind of text that has model texts and in texts of at least --new-models models; otherwise they are
silent.

Contractions (--entries-before, the entries table of a re-measurement that read the pairs the way the candidates
were counted, entries_1b.tsv): the candidates were counted with "don't" read as "do" and "it's" as "its", the CLI
now reads a word with an apostrophe as itself (textspec.keeps_form), and only the pairs can be counted again. An
entry that lost more than --fell-share (half) of its occurrences on the pairs from that table owed most of its
candidate numbers to a contraction or a possessive ("its a real" to "it's a real"), so those numbers do not describe
it: it keeps a level only when it passes the paired test, and is silent otherwise.

Names (--names-from): a word entry is dropped when texts write it with a capital letter inside a sentence most of
the time (OpenAI, Beowulf's): a name says what a text is about, not how it is written. The CLI already skips
capitalised words inside a sentence; this catches the same names where they open a sentence.
"""
import argparse
import collections
import csv
import datetime
import json
import os
import sys

import textspec as ts

FREQUENT_PER_M = 300  # the CLI's FREQUENT_PER_M: units this common are reported only where a document overuses them
FREQUENT_RATIO = 8
LEVEL_CODE = {"error": 2, "warning": 1, "silent": 0}


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def read_tsv(path):
    with open(path, encoding="utf-8") as f:
        for line in f:
            yield line.rstrip("\n").split("\t")


def unit_kind(kind):
    k = kind.strip().lower()
    if k in ("lex.word", "word"):
        return "word"
    if k in ("lex.phrase", "phrase"):
        return "phrase"
    return None


def levels_from_table(path):
    """{key: (level, score, extra columns)} for words and phrases."""
    rows = read_tsv(path)
    header = None
    out = {}
    new_block = False
    for cols in rows:
        if not cols or not any(cols):
            continue
        if cols[0].startswith("#"):
            new_block = new_block or "new" in cols[0].lower()
            continue
        if header is None:
            low = [c.strip().lower() for c in cols]
            if "key" in low and "level" in low:
                header = low
                continue
            header = ["key", "kind", "score", "level"] + [f"c{i}" for i in range(4, len(cols))]
        rec = dict(zip(header, cols))
        if not unit_kind(rec.get("kind", "")):
            continue
        level = rec["level"].strip().lower()
        if level not in LEVEL_CODE:
            raise SystemExit(f"{path}: unknown level {rec['level']!r} for {rec['key']!r}")
        is_new = new_block or rec.get("new", "").strip().lower() in ("yes", "true", "1", "new") or \
            rec.get("block", "").strip().lower() == "new" or rec.get("source", "").strip().lower() == "new"
        out[rec["key"]] = (level, float(rec["score"]) if rec.get("score") not in (None, "") else None, rec, is_new)
    return out


def levels_from_cut(path, error_at, warning_at):
    """Levels by rank in a cut table: errors until human text reaches error_at findings per 1000 words."""
    out = {}
    header = None
    cuts = {"error": None, "warning": None}
    for cols in read_tsv(path):
        if header is None:
            header = cols
            ix = {c: i for i, c in enumerate(cols)}
            continue
        rank, rule, key, score, cum_h = (int(cols[ix["rank"]]), cols[ix["rule"]], cols[ix["key"]],
                                         float(cols[ix["score"]]), float(cols[ix["cum_H_per_1000"]]))
        level = "error" if cuts["error"] is None else "warning" if cuts["warning"] is None else None
        if level is None:
            break
        if unit_kind(rule):
            out[key] = (level, score, {"rr": cols[ix["rr"]]}, False)
        if cuts["error"] is None and cum_h >= error_at:
            cuts["error"] = (rank, score, cum_h)
        if cuts["warning"] is None and cum_h >= warning_at:
            cuts["warning"] = (rank, score, cum_h)
    log(f"cut: errors to rank {cuts['error']}, warnings to rank {cuts['warning']} (rank, score, human per 1000)")
    return out, cuts


def occurrences(entries_path, keys):
    """{key: (passes-the-paired-test inputs row, occurrences on all pairs)} for the words and phrases in keys."""
    csv.field_size_limit(1 << 30)
    out = {}
    with open(entries_path, encoding="utf-8") as f:
        for r in csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE):
            if r["rule"] in ("lex.word", "lex.phrase") and r["key"] in keys:
                out[r["key"]] = (r, sum(int(r[c]) for c in ("M_occ", "H_occ", "chk_M_occ", "chk_H_occ")))
    return out


def paired_test(levels, entries_path, a, before_path=None):
    """Apply the paired test to the words and phrases of the levels table (see the module docstring)."""
    passed = {}
    now = occurrences(entries_path, levels)
    for key, (r, _) in now.items():
        seen, higher = int(r["strata_seen"]), int(r["strata_higher"])
        passed[key] = (float(r["lb"]) >= a.min_lb and int(r["M_docs"]) >= a.min_docs and seen >= a.min_strata
                       and higher >= a.strata_share * seen)
    fell = set()
    if before_path:
        fell = {k for k, (_, n) in occurrences(before_path, levels).items()
                if n - now.get(k, (None, 0))[1] > a.fell_share * n}
        log(f"contractions: {len(fell)} entries lost more than {a.fell_share:.0%} of their occurrences on the pairs")
    down = {"error": "warning", "warning": "silent", "silent": "silent"}
    moved = collections.Counter()
    out = {}
    for key, (level, score, rec, is_new) in levels.items():
        if not is_new and level != "silent" and not passed.get(key, False):
            to = "silent" if key in fell else down[level]
            moved[f"{level} -> {to}"] += 1
            level = to
        out[key] = (level, score, rec, is_new)
    log("paired test: " + ", ".join(f"{k}: {v}" for k, v in sorted(moved.items())))
    return out


def is_name(s, j):
    """The CLI's rule (engine.ts isName): ALLCAPS of two or more letters, or a capitalised word inside a segment."""
    return (len(s) > 1 and s.isupper()) or (j > 0 and s[:1].isupper())


def new_check(levels, forms, corpus, a):
    """Silence new entries that are not found in every kind of model text and in texts of enough models."""
    mirrors = [json.loads(l) for l in open(f"{corpus}/mirrors.jsonl", encoding="utf-8")]
    kinds = {m["kind"] for m in mirrors}
    want = {k: (lv, sc, rec, new) for k, (lv, sc, rec, new) in levels.items() if new and lv != "silent"}
    where = collections.defaultdict(lambda: (set(), set()))
    for m in mirrors:
        text = open(f"{corpus}/mirrors/{m['model']}/{m['id']}.md", encoding="utf-8").read()
        found = set()
        for seg in ts.segments(ts.mask(text)):
            lem = ["\u0000" if is_name(w, j) else ts.lemma_of(ts.key(w), forms) for j, (_, _, w) in enumerate(seg)]
            for n in range(1, 5):
                for i in range(len(lem) - n + 1):
                    g = " ".join(lem[i:i + n])
                    if g in want:
                        found.add(g)
        for g in found:
            where[g][0].add(m["kind"])
            where[g][1].add(m["model"])
    out = dict(levels)
    silenced = []
    for key, (lv, sc, rec, new) in want.items():
        ks, ms = where[key]
        if ks != kinds or len(ms) < a.new_models:
            out[key] = ("silent", sc, rec, new)
            silenced.append(key)
    log(f"new entries: {len(want) - len(silenced)} of {len(want)} kept; silenced: {', '.join(sorted(silenced))}")
    return out


def names_of(word_keys, texts_path, min_seen, share):
    """Word entries that are names: inside a segment (not its first word, where any word is capitalised) the texts
    write them with a capital letter at least `share` of the time, in at least `min_seen` occurrences. texts_path is a
    jsonl file with a "text" field per line, such as the documents of the re-measurement (remeasure/prepare.py)."""
    cap, low = collections.Counter(), collections.Counter()
    with open(texts_path, encoding="utf-8") as f:
        for line in f:
            text = json.loads(line).get("text") or ""
            for seg in ts.segments(ts.mask(text)):
                for _, _, w in seg[1:]:
                    k = ts.key(w)
                    if k in word_keys:
                        (cap if w[:1].isupper() else low)[k] += 1
    return {k for k in word_keys if cap[k] >= min_seen and cap[k] >= share * (cap[k] + low[k])}


def sub_ngrams(words):
    n = len(words)
    for m in range(1, n):
        for i in range(n - m + 1):
            yield " ".join(words[i:i + m])


def build(cand, levels, source):
    units = cand["units"]
    out_units = {}
    firing = set()
    missing = 0
    for key, (level, score, rec, is_new) in levels.items():
        if level == "silent":
            continue
        u = units.get(key)
        if u is None and not is_new:
            missing += 1
        ratio = u["ratio"] if u else None
        if rec.get("rr") not in (None, "") and ratio is None:
            ratio = float(rec["rr"])
        if score is not None:
            cap = 2 ** score
            ratio = cap if ratio is None else min(ratio, cap)
        perm = float(rec["perm_h"]) if rec.get("perm_h") not in (None, "") else (u["perM_H"] if u else 0.0)
        e = {"n": len(key.split(" ")), "perM_H": perm, "x": float(f"{ratio:.3g}") if ratio else 1.0, "lv": LEVEL_CODE[level]}
        if u and u["perM_H"] >= FREQUENT_PER_M and u["ratio"] < FREQUENT_RATIO:
            e["fq"] = 1
        out_units[key] = e
        firing.add(key)
    if missing:
        log(f"note: {missing} entries of the levels table are not among the candidates and not marked new; kept anyway")
    # Silent candidates that shield a firing unit.
    shields = 0
    silent_new = [k for k, (level, _, _, is_new) in levels.items() if is_new and level == "silent"]
    for key in list(units) + silent_new:
        if key in out_units:
            continue
        ws = key.split(" ")
        if len(ws) > 1 and any(s in firing for s in sub_ngrams(ws)):
            out_units[key] = {"lv": 0}
            shields += 1
    words_used = {w for k in out_units for w in k.split(" ")}
    pairs = cand.get("pairs")
    if pairs:
        words_used |= set(pairs["vocab"])
    # A form the CLI keeps as itself (a contraction, textspec.keeps_form) changes no lookup, whatever the candidates'
    # table says.
    forms = {f: l for f, l in cand["forms"].items()
             if (f in words_used or l in words_used) and ts.lemma_of(f, cand["forms"]) != f}
    n_err = sum(1 for e in out_units.values() if e["lv"] == 2)
    n_warn = sum(1 for e in out_units.values() if e["lv"] == 1)
    log(f"units: {n_err} error, {n_warn} warning, {shields} silent shields (of {len(units)} candidates); "
        f"forms {len(forms)} of {len(cand['forms'])}")
    pack = {
        "lang": cand["lang"],
        "built": datetime.date.today().isoformat(),
        "version": 2,
        "format": "levels",
        "source": source,
        "human_sources": cand.get("human_sources", []),
        "forms": forms,
        "units": dict(sorted(out_units.items())),
        "patterns": {},
    }
    if pairs:
        pack["pairs"] = pairs
    return pack


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--candidates", required=True, help="pack in format 1 (build.py): forms, units, pairs")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--levels", help="levels table (levels_en.tsv)")
    g.add_argument("--cut", help="cut table of a ranking (stand-in)")
    ap.add_argument("--error-at", type=float, default=2.5, help="with --cut: human findings per 1000 words at the error cut")
    ap.add_argument("--warning-at", type=float, default=6.0, help="with --cut: the same at the warning cut")
    ap.add_argument("--entries", help="entries table of the re-measurement (entries_1b.tsv): apply the paired test")
    ap.add_argument("--entries-before", help="entries table of a re-measurement with the candidates' reading of "
                    "contractions: an entry that lost more than --fell-share of its occurrences fails the paired test "
                    "to silent")
    ap.add_argument("--fell-share", type=float, default=0.5)
    ap.add_argument("--min-lb", type=float, default=2.0)
    ap.add_argument("--min-docs", type=int, default=30)
    ap.add_argument("--min-strata", type=int, default=6)
    ap.add_argument("--strata-share", type=float, default=0.75)
    ap.add_argument("--new-check", help="corpus of pairs (rules_on_pairs.py layout) for the entries of the new block")
    ap.add_argument("--new-models", type=int, default=3)
    ap.add_argument("--names-from", help="jsonl of texts (a \"text\" field per line): drop word entries that they write as names")
    ap.add_argument("--name-min-seen", type=int, default=3)
    ap.add_argument("--name-share", type=float, default=0.6)
    ap.add_argument("--keep-patterns", help="copy the measured rule statistics from this pack (format 2)")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    cand = json.load(open(a.candidates, encoding="utf-8"))
    if cand.get("version", 1) != 1 or "units" not in cand:
        raise SystemExit("--candidates must be a pack built by build.py (format 1)")
    if a.levels:
        levels = levels_from_table(a.levels)
        source = {"levels": os.path.basename(a.levels)}
    else:
        levels, cuts = levels_from_cut(a.cut, a.error_at, a.warning_at)
        source = {"levels": f"stand-in: {os.path.basename(a.cut)}", "error_at_human_per_1000": a.error_at,
                  "warning_at_human_per_1000": a.warning_at, "error_score": cuts["error"][1] if cuts["error"] else None,
                  "warning_score": cuts["warning"][1] if cuts["warning"] else None}
    if a.entries:
        levels = paired_test(levels, a.entries, a, a.entries_before)
        source["paired_test"] = {"entries": os.path.basename(a.entries), "min_lb": a.min_lb, "min_docs": a.min_docs,
                                 "min_strata": a.min_strata, "strata_share": a.strata_share}
        if a.entries_before:
            source["paired_test"]["entries_before"] = os.path.basename(a.entries_before)
            source["paired_test"]["fell_share"] = a.fell_share
    if a.names_from:
        words = {k for k, (lv, _, _, _) in levels.items() if " " not in k and lv != "silent"}
        names = names_of(words, a.names_from, a.name_min_seen, a.name_share)
        for k in names:
            del levels[k]
        log(f"names: {len(names)} word entries dropped: {', '.join(sorted(names))}")
        source["names_from"] = {"texts": os.path.basename(a.names_from), "min_seen": a.name_min_seen, "share": a.name_share}
    if a.new_check:
        levels = new_check(levels, cand["forms"], a.new_check, a)
        source["new_check"] = {"corpus": os.path.basename(os.path.normpath(a.new_check)), "min_models": a.new_models}
    source["candidates"] = f"{os.path.basename(a.candidates)} built {cand.get('built', '?')}"
    pack = build(cand, levels, source)
    if a.keep_patterns and os.path.exists(a.keep_patterns):
        old = json.load(open(a.keep_patterns, encoding="utf-8"))
        pack["patterns"] = old.get("patterns", {})
        if "rules" in old:
            pack["rules"] = old["rules"]
    tmp = a.out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(pack, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, a.out)
    log(f"wrote {a.out} ({os.path.getsize(a.out) / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
