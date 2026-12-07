"""Measures the rules of patterns.json on matched pairs and writes their levels into a pack of format 2.

    .venv/bin/python rules_on_pairs.py --pairs <corpus dir> --pack ../packs/en.json [--table rules_en.tsv]

The corpus of pairs is laid out like the one pairs/ builds (see README.md, "A corpus of matched pairs"):
  <dir>/meta.jsonl            one line per human text: id, kind (article, answer, doc, ...), paired (true when a
                              model text was written to the same request)
  <dir>/anchors/<kind>/<id>.md
  <dir>/mirrors.jsonl         one line per model text: id (of its human text), kind, model
  <dir>/mirrors/<model>/<id>.md

Counting: every rule for the language (langs "en" or "*") is matched on the masked text as the CLI does it (policy
rules on the raw text), detector rules run lab/structure.py, and markup rules other than the table rule skip code
blocks and tables. Words are the CLI's words.

For each rule:
  perK_H  matches per 1000 words of all human texts of the corpus, paired or not, of the kinds where the rule can be
          measured. Rules that read markup (kind "markup", or "reads_markup": true) skip the kinds given by
          --no-markup (default: article), whose human texts were stored without any markup.
  rr      Mantel-Haenszel rate ratio, model rate over human rate, over the pairs, stratified by kind. One
          pseudo-event split by words keeps a rule never seen at rr = 1 (the same estimator as remeasure/measure.py).
  lb      one-sided 95% lower bound of rr: the 5th percentile over --boot resamples of the pairs within each kind
          (fixed seed). Resampling whole pairs keeps a text that repeats a rule from looking like many texts.
  level   error when lb >= --error-lb and perK_H <= --error-human; warning when lb >= --warning-lb (the model rate is
          at least twice the human rate at the lower bound); silent otherwise. A rule marked "mined" in
          patterns.json was found on the same pairs it is measured on, so it must clear every threshold by the
          factor --mined-margin. A rule marked "policy" (the em dash, a phrase without a verb set off after a noun) is the
          owner's rule: it gets the level "policy" whatever it measures, and the table shows its measurement.

Then the false-alarm budget. The CLI (cli/src/cli.ts, Node.js 23.6 or newer) checks every human text with the pack,
words, phrases and rules together, the policy rules left out. While error-level findings exceed --budget per 1000
words over all human texts, or --kind-budget for one kind, the error-level rule with the most findings in the
worst scope drops to warning. Words and phrases are not changed here; when they alone exceed the budget, the
script says so and exits with 1.
"""
import argparse
import collections
import json
import os
import subprocess
import sys

import numpy as np

import structure
import textspec as ts

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
NODE = os.environ.get("NODE", "node")
SEED = 20221130


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def load_corpus(d):
    meta = [json.loads(l) for l in open(f"{d}/meta.jsonl", encoding="utf-8")]
    mirrors = [json.loads(l) for l in open(f"{d}/mirrors.jsonl", encoding="utf-8")]
    human = {m["id"]: {"id": m["id"], "kind": m["kind"], "path": f"{d}/anchors/{m['kind']}/{m['id']}.md"} for m in meta}
    pairs = []
    for m in mirrors:
        h = human.get(m["id"])
        if not h:
            raise SystemExit(f"mirror {m['model']}/{m['id']} has no human text in meta.jsonl")
        pairs.append({"id": m["id"], "kind": h["kind"], "model": m["model"], "human": h["path"],
                      "path": f"{d}/mirrors/{m['model']}/{m['id']}.md"})
    return list(human.values()), pairs


def rules_for(lang):
    pats = json.load(open(f"{HERE}/patterns.json", encoding="utf-8"))["patterns"]
    out = []
    for p in pats:
        if "*" not in p["langs"] and lang not in p["langs"]:
            continue
        if p.get("detector"):
            fn = structure.DETECTORS[p["detector"]]
            starts = lambda t, fn=fn: [a for a, _ in fn(t)]
        else:
            rx = ts.compile_pattern(p["regex"], p.get("case") == "sensitive")
            if p.get("policy"):
                starts = lambda t, rx=rx: [m.start() for m in rx.finditer(t) if m.end() > m.start()]
            else:
                starts = lambda t, rx=rx: [m.start() for m in rx.finditer(ts.mask(t)) if m.end() > m.start()]
        if p["kind"] == "markup" and p["id"] != "md.table":
            # as the CLI does with a pack of format 2: markup rules do not look inside code blocks and tables
            starts = lambda t, f=starts: (lambda bl: [a for a in f(t) if not structure.in_code_or_table(bl, a)])(structure.blocks(t))
        out.append((p, starts))
    return out


def reads_markup(p):
    """A rule that needs markup to match: every markup rule, and a rule of another kind marked "reads_markup" (a
    heading is markup, whatever the rule that reads it is about)."""
    return p["kind"] == "markup" or p.get("reads_markup") is True


def count(path, rules):
    text = open(path, encoding="utf-8").read()
    words = len(ts.WORD_RE.findall(ts.mask(text)))
    return words, [len(fn(text)) for _, fn in rules]


def mh_rr(A, B, Mw, Hw):
    """Mantel-Haenszel rate ratio over strata (last axis) with one pseudo-event split by words (remeasure/measure.py).
    A, B: model and human counts; Mw, Hw: model and human words. Leading axes are broadcast (resamples)."""
    T = Mw + Hw
    ok = (Mw > 0) & (Hw > 0)
    Tz = np.where(ok, T, 1.0)
    R = (A * np.where(ok, Hw / Tz, 0.0)).sum(-1)
    S = (B * np.where(ok, Mw / Tz, 0.0)).sum(-1)
    Mp = np.where(ok, Mw, 0.0).sum(-1)
    Hp = np.where(ok, Hw, 0.0).sum(-1)
    Tp = Mp + Hp
    R = R + (Mp / Tp) * Hp / Tp
    S = S + (Hp / Tp) * Mp / Tp
    return R / S


def measure(pairs, pcounts, kinds_ok, n_boot):
    """rr and lb per rule. pcounts: list of (m_words, m_counts, h_words, h_counts) per pair."""
    strata = sorted({p["kind"] for p in pairs})
    s_of = np.array([strata.index(p["kind"]) for p in pairs])
    mw = np.array([c[0] for c in pcounts], float)
    hw = np.array([c[2] for c in pcounts], float)
    mc = np.array([c[1] for c in pcounts], float)  # pairs x rules
    hc = np.array([c[3] for c in pcounts], float)
    rng = np.random.default_rng(SEED)
    # Resample weights: n_boot x pairs, drawn within each stratum.
    Wt = np.zeros((n_boot, len(pairs)))
    for s in range(len(strata)):
        idx = np.flatnonzero(s_of == s)
        draws = rng.integers(0, len(idx), size=(n_boot, len(idx)))
        for b in range(n_boot):
            np.add.at(Wt[b], idx[draws[b]], 1.0)
    onehot = np.zeros((len(pairs), len(strata)))
    onehot[np.arange(len(pairs)), s_of] = 1.0
    out = []
    for r in range(mc.shape[1]):
        use = np.array([kinds_ok[r](strata[s]) for s in range(len(strata))], float)  # strata where measurable
        def per_stratum(W):
            A = (W * mc[:, r]) @ onehot
            B = (W * hc[:, r]) @ onehot
            return A * use, B * use, (W * mw) @ onehot * use, (W * hw) @ onehot * use
        A, B, Mw, Hw = per_stratum(np.ones(len(pairs)))
        if Mw.sum() == 0:
            out.append(None)
            continue
        rr = float(mh_rr(A, B, Mw, Hw))
        A, B, Mw, Hw = per_stratum(Wt)
        boot = mh_rr(A, B, Mw, Hw)
        out.append({"rr": rr, "lb": float(np.quantile(boot, 0.05)),
                    "m": int(mc[:, r] @ np.array([use[s] for s in s_of])), "h": int(hc[:, r] @ np.array([use[s] for s in s_of])),
                    "m_docs": int(((mc[:, r] > 0) * np.array([use[s] for s in s_of])).sum()),
                    "h_docs": int(((hc[:, r] > 0) * np.array([use[s] for s in s_of])).sum()),
                    "pairs": int(sum(use[s] for s in s_of))})
    return out


def level_of(p, st, a):
    if p.get("policy"):
        return "policy"
    if st is None:
        return "silent"
    k = a.mined_margin if p.get("mined") else 1.0
    if st["lb"] >= a.error_lb * k and st["perK_H"] <= a.error_human / k:
        return "error"
    if st["lb"] >= a.warning_lb * k:
        return "warning"
    return "silent"


def run_cli(pack_dir, files, lang):
    """{file: report} from the CLI's JSON output."""
    out = {}
    env = {**os.environ, "WRITEHUMAN_PACKS": pack_dir}
    for i in range(0, len(files), 200):
        chunk = files[i:i + 200]
        r = subprocess.run([NODE, f"{ROOT}/cli/src/cli.ts", "check", "--lang", lang, "--format", "json", *chunk],
                           capture_output=True, text=True, env=env)
        if r.returncode not in (0, 1):
            raise SystemExit(f"the CLI failed: {r.stderr.strip()}")
        for rep in json.loads(r.stdout):
            out[rep["file"]] = rep
    return out


def policy_rules():
    """Ids of the policy rules of patterns.json: the owner's rules, errors left out of the score and the budget."""
    return {p["id"] for p in json.load(open(f"{HERE}/patterns.json", encoding="utf-8"))["patterns"] if p.get("policy")}


def budget_table(human, reports):
    """Error-level findings per 1000 words (policy rules left out), overall and per kind, and by rule and kind."""
    words = collections.Counter()
    errs = collections.Counter()
    by_rule = collections.defaultdict(collections.Counter)
    policy = policy_rules()
    for h in human:
        rep = reports[h["path"]]
        words[h["kind"]] += rep["words"]
        for f in rep["findings"]:
            if f["severity"] == "error" and f["rule"] not in policy:
                errs[h["kind"]] += 1
                by_rule[f["rule"]][h["kind"]] += 1
    rates = {k: 1000 * errs[k] / words[k] for k in words}
    rates["all"] = 1000 * sum(errs.values()) / sum(words.values())
    return rates, by_rule, words


def write_pack(path, pack):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(pack, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--pairs", required=True, help="corpus of matched pairs (meta.jsonl, mirrors.jsonl, anchors/, mirrors/)")
    ap.add_argument("--pack", required=True, help="pack of format 2 to update (pack_levels.py)")
    ap.add_argument("--lang", default="en")
    ap.add_argument("--no-markup", default="article", help="kinds whose human texts carry no markup (comma list)")
    ap.add_argument("--error-lb", type=float, default=4.0)
    ap.add_argument("--error-human", type=float, default=0.25, help="largest human rate per 1000 words of an error")
    ap.add_argument("--warning-lb", type=float, default=2.0)
    ap.add_argument("--mined-margin", type=float, default=1.25)
    ap.add_argument("--boot", type=int, default=2000)
    ap.add_argument("--budget", type=float, default=4.0, help="error-level findings per 1000 human words, all kinds")
    ap.add_argument("--kind-budget", type=float, default=5.0, help="the same for each kind")
    ap.add_argument("--table", help="write the measurement of every rule to this TSV file")
    a = ap.parse_args()

    pack = json.load(open(a.pack, encoding="utf-8"))
    if pack.get("version", 1) < 2:
        raise SystemExit(f"{a.pack} is not a pack of format 2 (pack_levels.py)")
    human, pairs = load_corpus(a.pairs)
    rules = rules_for(a.lang)
    no_markup = {k for k in a.no_markup.split(",") if k}
    kinds_ok = [(lambda k, p=p: not (reads_markup(p) and k in no_markup)) for p, _ in rules]
    log(f"{len(human)} human texts, {len(pairs)} pairs, {len(rules)} rules")

    hcount = {h["path"]: count(h["path"], rules) for h in human}
    pcounts = []
    for p in pairs:
        mw, mcs = count(p["path"], rules)
        hw, hcs = hcount[p["human"]]
        pcounts.append((mw, mcs, hw, hcs))
    stats = measure(pairs, pcounts, kinds_ok, a.boot)

    table = []
    for r, (p, _) in enumerate(rules):
        ok_h = [h for h in human if kinds_ok[r](h["kind"])]
        hw = sum(hcount[h["path"]][0] for h in ok_h)
        hn = sum(hcount[h["path"]][1][r] for h in ok_h)
        st = stats[r]
        if st is not None:
            st["perK_H"] = 1000 * hn / hw if hw else 0.0
        table.append((p, st, level_of(p, st, a)))

    patterns = {}
    for p, st, level in table:
        if st is None or level == "policy":
            continue
        patterns[p["id"]] = {"perK_H": float(f"{st['perK_H']:.3g}"), "rr": float(f"{st['rr']:.3g}"),
                             "lb": float(f"{st['lb']:.3g}"), "level": level, "pairs": st["pairs"],
                             "m_docs": st["m_docs"], "h_docs": st["h_docs"]}
    pack["patterns"] = patterns

    # The false-alarm budget, with the CLI on every human text.
    pack_dir = os.path.dirname(os.path.abspath(a.pack))
    files = [h["path"] for h in human]
    demoted = []
    while True:
        write_pack(a.pack, pack)
        reports = run_cli(pack_dir, files, a.lang)
        rates, by_rule, words = budget_table(human, reports)
        worst = max(((k, v / (a.budget if k == "all" else a.kind_budget)) for k, v in rates.items()), key=lambda kv: kv[1])
        if worst[1] <= 1:
            break
        cands = [rid for rid, st in patterns.items() if st["level"] == "error"]
        if not cands:
            log(f"words and phrases alone give {rates}; over the budget. Change their levels (pack_levels.py).")
            break
        scope = worst[0]
        rid = max(cands, key=lambda r: sum(by_rule[r].values()) if scope == "all" else by_rule[r][scope])
        patterns[rid]["level"] = "warning"
        demoted.append(rid)
        log(f"budget: {scope} at {rates[scope]:.2f} per 1000 words; {rid} drops to warning")
    pack["rules"] = {"measured_on": os.path.basename(os.path.normpath(a.pairs)), "pairs": len(pairs),
                     "human_texts": len(human), "error_lb": a.error_lb, "error_human_perK": a.error_human,
                     "warning_lb": a.warning_lb, "mined_margin": a.mined_margin, "budget": a.budget,
                     "kind_budget": a.kind_budget, "demoted_for_budget": demoted,
                     "human_errors_per_1000": {k: round(v, 2) for k, v in sorted(rates.items())}}
    write_pack(a.pack, pack)

    lines = ["rule\tkind\tmined\tlevel\tperK_H\trr\tlb\tm\th\tm_docs\th_docs\tpairs"]
    for p, st, level in table:
        level = patterns.get(p["id"], {}).get("level", level)
        if st is None:
            lines.append(f"{p['id']}\t{p['kind']}\t{int(bool(p.get('mined')))}\t{level}\t\t\t\t\t\t\t\t0")
            continue
        lines.append(f"{p['id']}\t{p['kind']}\t{int(bool(p.get('mined')))}\t{level}\t{st['perK_H']:.3f}\t{st['rr']:.2f}\t"
                     f"{st['lb']:.2f}\t{st['m']}\t{st['h']}\t{st['m_docs']}\t{st['h_docs']}\t{st['pairs']}")
    out = "\n".join(lines) + "\n"
    if a.table:
        open(a.table, "w", encoding="utf-8").write(out)
    sys.stdout.write(out)
    log("human error-level findings per 1000 words (policy rules left out): "
        + ", ".join(f"{k} {v:.2f}" for k, v in sorted(rates.items())) + f" over {dict(words)} words")
    over = rates["all"] > a.budget or any(v > a.kind_budget for k, v in rates.items() if k != "all")
    sys.exit(1 if over else 0)


if __name__ == "__main__":
    main()
