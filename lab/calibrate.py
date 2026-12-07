"""Writes the verdict cut-offs of a pack of format 2 (<lang>.calib.json) from human texts.

    .venv/bin/python calibrate.py --pairs <corpus dir> --pack ../packs/en.json

The CLI (Node.js 23.6 or newer) checks every human text of the corpus (meta.jsonl, anchors/; the layout is the one
rules_on_pairs.py reads) with the pack. The score of a text is its number of error-level findings per 1000 words,
the policy rules (the em dash, a phrase without a verb set off after a noun) left out. The verdict is "human-like" up to the 75th percentile of the human scores,
"borderline" up to the 90th and "llm-like" above. With model texts in the corpus (mirrors.jsonl) their median is
written too, for reference. The table it prints is the false-alarm check: error-level and warning-level findings
per 1000 words by kind of human text.
"""
import argparse
import collections
import json
import os

import numpy as np

from rules_on_pairs import load_corpus, policy_rules, run_cli


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--pairs", required=True)
    ap.add_argument("--pack", required=True)
    ap.add_argument("--lang", default="en")
    a = ap.parse_args()
    pack_dir = os.path.dirname(os.path.abspath(a.pack))
    calib_path = os.path.join(pack_dir, f"{a.lang}.calib.json")
    if os.path.exists(calib_path):
        os.remove(calib_path)  # the scores do not depend on it; the verdicts of this run are not used
    human, pairs = load_corpus(a.pairs)
    reports = run_cli(pack_dir, [h["path"] for h in human] + [p["path"] for p in pairs], a.lang)

    policy = policy_rules()

    def score(rep):
        n = sum(1 for f in rep["findings"] if f["severity"] == "error" and f["rule"] not in policy)
        return 1000 * n / rep["words"] if rep["words"] else 0.0

    hs = np.array([score(reports[h["path"]]) for h in human])
    ms = np.array([score(reports[p["path"]]) for p in pairs])
    q = lambda xs, p: round(float(np.percentile(xs, p)), 2)
    calib = {
        "human": {"p50": q(hs, 50), "p75": q(hs, 75), "p90": q(hs, 90), "p95": q(hs, 95)},
        "llm": {"p50": q(ms, 50)} if len(ms) else {},
        "n_human": len(hs), "n_llm": len(ms),
        "score": "error-level findings per 1000 words, policy rules left out",
        "corpus": os.path.basename(os.path.normpath(a.pairs)),
    }
    with open(calib_path, "w", encoding="utf-8") as f:
        json.dump(calib, f, indent=1)
        f.write("\n")
    print(f"wrote {calib_path}: {json.dumps(calib['human'])}, model median {calib['llm'].get('p50')}")

    words = collections.Counter()
    cnt = collections.defaultdict(collections.Counter)
    for h in human:
        rep = reports[h["path"]]
        words[h["kind"]] += rep["words"]
        for f in rep["findings"]:
            if f["rule"] not in policy:
                cnt[h["kind"]][f["severity"]] += 1
    print("kind\ttexts\twords\terror_per_1000\twarning_per_1000")
    for k in sorted(words):
        n = sum(1 for h in human if h["kind"] == k)
        print(f"{k}\t{n}\t{words[k]}\t{1000 * cnt[k]['error'] / words[k]:.2f}\t{1000 * cnt[k]['warning'] / words[k]:.2f}")
    tw = sum(words.values())
    print(f"all\t{len(human)}\t{tw}\t{1000 * sum(c['error'] for c in cnt.values()) / tw:.2f}\t"
          f"{1000 * sum(c['warning'] for c in cnt.values()) / tw:.2f}")


if __name__ == "__main__":
    main()
