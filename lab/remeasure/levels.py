"""Levels file for the builders, and the rates at its cuts.

uv run --with numpy python -I levels.py <docs.jsonl> <p1 dir> <work dir> <tables dir> [<new_units dir>]
    [--cuts <levels_summary.json of an earlier run>]

Ranking pack_cap_ub_noskel (measure.py): score = min(pack lb (log2), log2 of the paired one-sided 95% upper
bound); sentence skeletons are not ranked and stay silent. The cut is chosen on the check split, on three
corpora weighted equally: cleaned LLMTrace, HAP-E openings the original build never saw, and the Claude
corpus (corpus/train; human side = all its anchors, docs included). "error" down to the cut where the human rate
reaches 2.5 error-level findings per 1000 words, "warning" down to 6, "silent" below.

--cuts keeps the two score cut-offs of an earlier run instead of choosing them again, so that a re-measurement
after a change in counting (the contraction rule of lab/textspec.py keeps_form) moves only the entries whose
scores moved. The regex rules counted here have changed since the cut was chosen (they get their levels from
lab/rules_on_pairs.py now), so a new cut would also move entries the change never touched.

With <new_units dir> (new_units.py), the passing new units are added as a block "new" with a level from the same
two score cut-offs (newcount.ts measures what they add).

Writes <tables>/levels_en.tsv, <tables>/levels_rates.tsv, <tables>/claude_by_model.tsv, <tables>/human_by_kind.tsv,
<tables>/tweets_by_source.tsv, <work>/levels_pack.json (the size check).
"""
import csv
import glob
import gzip
import json
import math
import os
import sys

import numpy as np

args = sys.argv[1:]
cuts_from = None
if "--cuts" in args:
    i = args.index("--cuts")
    cuts_from = args[i + 1]
    del args[i:i + 2]
docs_path, p1, work, tables = args[:4]
new_dir = args[4] if len(args) > 4 else None
csv.field_size_limit(1 << 30)
ERR_H, WARN_H = 2.5, 6.0

ent = list(csv.DictReader(open(f"{tables}/entries.tsv", encoding="utf-8"), delimiter="\t", quoting=csv.QUOTE_NONE))
NK = len(ent)
kind_of = {"lex.word": "word", "lex.phrase": "phrase", "tpl": "skeleton", "regex": "regex"}
KIND = np.array([kind_of[e["rule"]] for e in ent], object)
pk = np.array([float(e["pack_lb_log2"]) for e in ent])
rr = np.array([float(e["rr"]) for e in ent]); lb = np.array([float(e["lb"]) for e in ent])
score = np.minimum(pk, np.log2(rr ** 2 / lb))
order = np.loadtxt(f"{work}/rank_pack_cap_ub_noskel.txt", dtype=np.int64)

meta = [json.loads(l) for l in open(docs_path, encoding="utf-8")]
for d in meta:
    d.pop("text")
ND = len(meta)
words = np.zeros(ND)
for f in glob.glob(f"{p1}/docs.*.tsv"):
    a = np.loadtxt(f, dtype=np.int64, skiprows=1, ndmin=2)
    words[a[:, 0]] = a[:, 1]
side = np.array([d["side"] == "M" for d in meta])
chk = np.array([d["split"] == "chk" for d in meta])
corp = np.array([d["corpus"] for d in meta], object)
unseen = np.array([d["corpus"] == "hape" and not d["hape_build"] for d in meta])
# groups for the cut: 0/1 LLMTrace, 2/3 HAP-E unseen, 4/5 Claude (human/model), check split only; -1 otherwise
grp = np.full(ND, -1)
grp[chk & (corp == "llmtrace")] = 0
grp[chk & unseen] = 2
grp[chk & (corp == "claude")] = 4
grp = np.where(grp >= 0, grp + side, -1)
GW = np.array([words[grp == g].sum() for g in range(6)])
kind_id = np.load(f"{work}/k_kind.npy")
recs = np.concatenate([np.fromfile(f, dtype=np.int32).reshape(-1, 4) for f in sorted(glob.glob(f"{p1}/rec.*.bin"))])
rdoc = recs[:, 0].astype(np.int64); rk = recs[:, 1].astype(np.int64)
use = np.where(kind_id[rk] <= 1, recs[:, 3], recs[:, 2]).astype(float)
del recs
g = grp[rdoc]
m = g >= 0
cnt = np.bincount(rk[m] * 6 + g[m], weights=use[m], minlength=NK * 6).reshape(NK, 6)

# new units (1c): the passing candidates of new_units.py get a level by the same score cut-offs; what they add is
# measured by newcount.ts
new = []
if new_dir:
    lines = [l for l in open(f"{new_dir}/new_units.tsv", encoding="utf-8") if not l.startswith("#")]
    new = [r for r in csv.DictReader(lines, delimiter="\t", quoting=csv.QUOTE_NONE) if r["passes"] == "yes"]

def per_k(c, w):
    return 1000 * c / max(w, 1)


cum = np.cumsum(cnt[order], axis=0)
rates = np.stack([1000 * cum[:, j] / GW[j] for j in range(6)], axis=1)
eq3_H = rates[:, [0, 2, 4]].mean(1); eq3_M = rates[:, [1, 3, 5]].mean(1)
if cuts_from:
    old = json.load(open(cuts_from))
    cut_err, cut_warn = old["cut_error_score"], old["cut_warning_score"]
    # the ranking is sorted by score, highest first; scores equal to a cut-off up to rounding count as reaching it
    K1 = int((score[order] >= cut_err - 1e-9).sum())
    K2 = int((score[order] >= cut_warn - 1e-9).sum())
else:
    K1 = int(np.searchsorted(eq3_H, ERR_H, side="right"))  # entries [0, K1) are errors
    K2 = int(np.searchsorted(eq3_H, WARN_H, side="right"))
    cut_err, cut_warn = score[order[K1 - 1]], score[order[K2 - 1]]
level = np.full(NK, "silent", dtype=object)
level[order[:K1]] = "error"
level[order[K1:K2]] = "warning"
# ties at the cut score: the builder will cut on the score, so entries with the same score as the last one in get it
level[(KIND != "skeleton") & (score >= cut_err)] = "error"
level[(KIND != "skeleton") & (score < cut_err) & (score >= cut_warn)] = "warning"
new_level = []
for r in new:
    s = float(r["score"])
    new_level.append("error" if s >= cut_err else "warning" if s >= cut_warn else "silent")


def lv_counts(lv):
    """Findings per document at one level."""
    mm = (level == lv)[rk]
    return np.bincount(rdoc[mm], weights=use[mm], minlength=ND)


err_doc = lv_counts("error"); warn_doc = lv_counts("warning")

# ---------------------------------------------------------------- levels file
with open(f"{tables}/levels_en.tsv", "w", encoding="utf-8") as f:
    f.write("block\tkey\tkind\tscore\tlevel\n")
    for i in range(NK):
        sc = score[i]
        f.write(f"pack\t{ent[i]['key']}\t{KIND[i]}\t{sc:.4g}\t{level[i]}\n")
    for r, lv in zip(new, new_level):
        f.write(f"new\t{r['key']}\t{'word' if len(r['key'].split()) == 1 else 'phrase'}\t{float(r['score']):.4g}\t{lv}\n")

# ---------------------------------------------------------------- rates at the cuts
def rate(c, mask):
    return per_k(c[mask].sum(), words[mask].sum())


groups = [("llmtrace", chk & (corp == "llmtrace")), ("hape_unseen", chk & unseen), ("claude", chk & (corp == "claude"))]
with open(f"{tables}/levels_rates.tsv", "w") as f:
    f.write("# check split; error = entries with level error; error+warning = both levels together\n")
    f.write("set\tcorpus\thuman_words\tmodel_words\terror_human\terror_model\terror_plus_warning_human\terror_plus_warning_model\n")
    for label, e, w in (("pack entries", err_doc, warn_doc),):
        eq = [[], [], [], []]
        for name, gm in groups:
            vals = [rate(e, gm & ~side), rate(e, gm & side), rate(e + w, gm & ~side), rate(e + w, gm & side)]
            for j, v in enumerate(vals):
                eq[j].append(v)
            f.write(f"{label}\t{name}\t{int(words[gm & ~side].sum())}\t{int(words[gm & side].sum())}\t" + "\t".join(f"{v:.2f}" for v in vals) + "\n")
        f.write(f"{label}\teq3 (mean of the three)\t\t\t" + "\t".join(f"{np.mean(v):.2f}" for v in eq) + "\n")

# ---------------------------------------------------------------- Claude corpus and tweets
claude = corp == "claude"
mod = np.array([d["model"] for d in meta], object)
stype = np.array([d["stype"] for d in meta], object)
paired = np.array([bool(d.get("paired")) for d in meta])
with open(f"{tables}/claude_by_model.tsv", "w") as f:
    f.write("# Claude corpus, all train texts (estimate and check split; the cap of the ranking saw the estimate part), error and warning findings per 1000 words\n")
    f.write("set\tsplit\tkind\tmodel\tdocs\twords\terror\twarning\n")
    for split_name, sm in (("all", np.ones(ND, bool)), ("chk", chk)):
        for k in ("article", "answer", "all"):
            km = np.ones(ND, bool) if k == "all" else stype == k
            rows = [(x, claude & side & km & sm & (mod == x)) for x in sorted(set(mod[claude & side]))]
            rows += [("all models", claude & side & km & sm), ("human anchors of these pairs", claude & ~side & km & sm & paired)]
            for name, mm in rows:
                if not mm.any():
                    continue
                f.write(f"claude\t{split_name}\t{k}\t{name}\t{mm.sum()}\t{int(words[mm].sum())}\t{rate(err_doc, mm):.2f}\t{rate(warn_doc, mm):.2f}\n")
with open(f"{tables}/human_by_kind.tsv", "w") as f:
    f.write("# false alarms: error and warning findings per 1000 words on all human train texts of the Claude corpus (paired and unpaired)\n")
    f.write("kind\tpaired\tdocs\twords\terror\twarning\toriginal_error_level\n")
    orig = np.zeros(NK, bool)
    orig[[i for i in range(NK) if ent[i]["pack_level"] == "error"]] = True
    # original error level: CLI counts
    for k in ("article", "answer", "doc", "all"):
        for pr in ("paired", "unpaired", "all"):
            mm = claude & ~side & ((stype == k) if k != "all" else True)
            if pr != "all":
                mm = mm & (paired if pr == "paired" else ~paired)
            if not mm.any():
                continue
            f.write(f"{k}\t{pr}\t{mm.sum()}\t{int(words[mm].sum())}\t{rate(err_doc, mm):.2f}\t{rate(warn_doc, mm):.2f}\t__ORIG_{k}_{pr}__\n")
tw = corp == "tweets"
with open(f"{tables}/tweets_by_source.tsv", "w") as f:
    f.write("# tweets-v5 train, human side from 2026: reported on its own\n")
    f.write("source\tdocs\twords\terror\twarning\n")
    for src in ("human", "ai_opus_std", "ai_opus_casual"):
        mm = tw & (mod == src)
        f.write(f"{src}\t{mm.sum()}\t{int(words[mm].sum())}\t{rate(err_doc, mm):.2f}\t{rate(warn_doc, mm):.2f}\n")

# original error level on the Claude human texts (CLI counts) to fill the placeholder column
cli_all = None
recs = np.concatenate([np.fromfile(f, dtype=np.int32).reshape(-1, 4) for f in sorted(glob.glob(f"{p1}/rec.*.bin"))])
origm = orig[recs[:, 1]]
oc = np.bincount(recs[origm, 0], weights=recs[origm, 3].astype(float), minlength=ND)
txt = open(f"{tables}/human_by_kind.tsv").read()
for k in ("article", "answer", "doc", "all"):
    for pr in ("paired", "unpaired", "all"):
        mm = claude & ~side & ((stype == k) if k != "all" else True)
        if pr != "all":
            mm = mm & (paired if pr == "paired" else ~paired)
        txt = txt.replace(f"__ORIG_{k}_{pr}__", f"{rate(oc, mm):.2f}")
open(f"{tables}/human_by_kind.tsv", "w").write(txt)

# ---------------------------------------------------------------- pack size with only these fields
units = {ent[i]["key"]: [round(float(score[i]), 2), level[i][0]] for i in range(NK) if KIND[i] in ("word", "phrase")}
for r, lv in zip(new, new_level):
    units[r["key"]] = [round(float(r["score"]), 2), lv[0]]
tpls = {ent[i]["key"]: [round(float(score[i]), 2), "s"] for i in range(NK) if KIND[i] == "skeleton"}
pats = {ent[i]["key"]: [round(float(score[i]), 2), level[i][0]] for i in range(NK) if KIND[i] == "regex"}
js = json.dumps({"units": units, "templates": tpls, "patterns": pats}, ensure_ascii=False, separators=(",", ":"))
open(f"{work}/levels_pack.json", "w", encoding="utf-8").write(js)
js_ns = json.dumps({"units": units, "patterns": pats}, ensure_ascii=False, separators=(",", ":"))
summary = {
    "cut_error_score": float(cut_err), "cut_warning_score": float(cut_warn), "K_error": K1, "K_warning": K2,
    "eq3_at_error_cut": [float(eq3_H[K1 - 1]), float(eq3_M[K1 - 1])], "eq3_at_warning_cut": [float(eq3_H[K2 - 1]), float(eq3_M[K2 - 1])],
    "levels": {f"{k}:{lv}": int(((KIND == k) & (level == lv)).sum()) for k in ("word", "phrase", "skeleton", "regex") for lv in ("error", "warning", "silent")},
    "new_levels": {lv: new_level.count(lv) for lv in ("error", "warning", "silent")},
    "json_bytes_all": len(js.encode()), "json_bytes_gzip": len(gzip.compress(js.encode())),
    "json_bytes_without_skeletons": len(js_ns.encode()), "json_bytes_without_skeletons_gzip": len(gzip.compress(js_ns.encode())),
    "levels_tsv_bytes": os.path.getsize(f"{tables}/levels_en.tsv"),
}
json.dump(summary, open(f"{work}/levels_summary.json", "w"), indent=1)
print(json.dumps(summary, indent=1))
