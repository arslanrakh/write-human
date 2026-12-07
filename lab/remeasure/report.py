"""Tables for the five questions of the brief, from measure.py and curves.ts outputs.

uv run --with numpy python -I report.py <docs.jsonl> <p1 dir> <work dir> <tables dir>

Writes into <tables>: level_holdup.tsv, level_holdup_findings.tsv, curves.tsv, curve_points.tsv, cut_<ranking>.tsv,
skeletons_surviving.tsv, regex_by_type.tsv, top200.tsv, worst100_errors.tsv, reproduction.tsv. When
<work>/examples.tsv exists (examples.ts), the example sentences go into top200.tsv and worst100_errors.tsv;
otherwise <work>/example_keys.tsv is written for examples.ts.
"""
import csv
import glob
import gzip
import json
import os
import sys

import numpy as np

docs_path, p1, work, tables = sys.argv[1:5]
csv.field_size_limit(1 << 30)


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ---------------------------------------------------------------- entries
cols = {}
with open(f"{tables}/entries.tsv", encoding="utf-8") as f:
    rd = csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE)
    head = next(rd)
    raw = list(rd)
for j, h in enumerate(head):
    v = [r[j] for r in raw]
    try:
        cols[h] = np.array([float(x) if x != "" else np.nan for x in v])
    except ValueError:
        cols[h] = np.array(v, object)
del raw
NK = len(cols["id"])
KIND = np.array([{"lex.word": "word", "lex.phrase": "phrase", "tpl": "skeleton", "regex": "regex"}[r] for r in cols["rule"]], object)
lb, rr = cols["lb"], cols["rr"]
meta = json.load(open(f"{work}/measure_meta.json"))
log("entries", NK)

# ---------------------------------------------------------------- documents and check-split counts by corpus
dm = [json.loads(l) for l in open(docs_path, encoding="utf-8")]
ND = len(dm)
d_side = np.array([d["side"] == "M" for d in dm])
d_hape = np.array([d["corpus"] == "hape" for d in dm])
d_build = np.array([bool(d["hape_build"]) for d in dm])
d_chk = np.array([d["split"] == "chk" for d in dm])
d_meas = np.array([d["split"] in ("est", "chk") for d in dm])  # all measured documents (tweets are set aside)
d_claude = np.array([d["corpus"] == "claude" for d in dm])
d_type = np.array([f"{d['corpus']}:{d['stype']}" for d in dm], object)
d_words = np.zeros(ND)
for f in glob.glob(f"{p1}/docs.*.tsv"):
    a = np.loadtxt(f, dtype=np.int64, skiprows=1, ndmin=2)
    d_words[a[:, 0]] = a[:, 1]
del dm
# 0/1 LLMTrace human/model, 2/3 HAP-E openings used by the original build, 4/5 HAP-E openings it never saw
# 6/7 Claude corpus (stage 1b)
grp = np.where(d_hape, np.where(d_build, 2, 4), np.where(d_claude, 6, 0)) + d_side
NG = 8
HC, MC = [0, 2, 4, 6], [1, 3, 5, 7]
GW = np.array([d_words[d_chk & (grp == g)].sum() for g in range(NG)])
recs = np.concatenate([np.fromfile(f, dtype=np.int32).reshape(-1, 4) for f in sorted(glob.glob(f"{p1}/rec.*.bin"))])
kind_id = np.load(f"{work}/k_kind.npy")
rk = recs[:, 1].astype(np.int64); rdoc = recs[:, 0].astype(np.int64)
use = np.where(kind_id[rk] <= 1, recs[:, 3], recs[:, 2]).astype(np.float64)
cli = recs[:, 3].astype(np.float64)
m = d_chk[rdoc]
chk4 = np.bincount(rk[m] * NG + grp[rdoc[m]], weights=use[m], minlength=NK * NG).reshape(NK, NG)
chk4_cli = np.bincount(rk[m] * NG + grp[rdoc[m]], weights=cli[m], minlength=NK * NG).reshape(NK, NG)
# est split, per type of text and side, for the regex table
REGEX = np.nonzero(KIND == "regex")[0]
mr = np.isin(rk, REGEX)
types = sorted(set(d_type))
t_idx = {t: i for i, t in enumerate(types)}
d_t = np.array([t_idx[t] for t in d_type])
del recs


def per_k(counts, words):
    return 1000 * counts / max(words, 1)


# ---------------------------------------------------------------- reproduction
lev = cols["pack_level"]
err = lev == "error"
rows = []
for name, hc in (("all", HC), ("llmtrace", [0]), ("hape", [2, 4]), ("hape_unseen_by_build", [4]), ("claude", [6])):
    mc = [c + 1 for c in hc]
    H = chk4_cli[err][:, hc].sum(); Mo = chk4_cli[err][:, mc].sum(); hw = GW[hc].sum(); mw = GW[mc].sum()
    rows.append((name, int(hw), int(mw), per_k(H, hw), per_k(Mo, mw), per_k(Mo, mw) / max(per_k(H, hw), 1e-9)))
with open(f"{tables}/reproduction.tsv", "w") as f:
    f.write("corpus\thuman_words\tmodel_words\terror_per_1000_human\terror_per_1000_model\tmodel_over_human\n")
    for r in rows:
        f.write("%s\t%d\t%d\t%.1f\t%.1f\t%.2f\n" % r)
log("reproduction", rows)

# ---------------------------------------------------------------- 1. how the pack's levels hold up
def bins(x):
    return np.select([x >= 8, x >= 2, x >= 1], ["lb>=8", "2<=lb<8", "1<=lb<2"], "lb<1")


B = bins(lb)
mocc, hocc = cols["M_occ"], cols["H_occ"]
judge = (mocc + hocc) >= 10
wrongway = rr < 1
with open(f"{tables}/level_holdup.tsv", "w") as f:
    f.write("kind\tpack_level\tentries\tlb>=2\t1<=lb<2\tlb<1\tof_which_rr<1\tlb>=8\tseen<10\t"
            "entries_seen>=10\tseen>=10:lb>=2\tseen>=10:1<=lb<2\tseen>=10:lb<1\tseen>=10:rr<1\n")
    for kd in ("word", "phrase", "skeleton", "regex"):
        for lv in ("error", "warning", "info", "silent", "unmeasured"):
            s = (KIND == kd) & (lev == lv)
            n = s.sum()
            if not n:
                continue
            sj = s & judge
            nj = max(sj.sum(), 1)
            pct = lambda m, d: f"{100 * m.sum() / d:.1f}%"
            f.write("\t".join([kd, lv, str(n), pct(s & (lb >= 2), n), pct(s & (lb >= 1) & (lb < 2), n), pct(s & (lb < 1), n),
                               pct(s & (lb < 1) & wrongway, n), pct(s & (lb >= 8), n), pct(s & ~judge, n), str(sj.sum()),
                               pct(sj & (lb >= 2), nj), pct(sj & (lb >= 1) & (lb < 2), nj), pct(sj & (lb < 1), nj), pct(sj & wrongway, nj)]) + "\n")
# where the original error-level findings come from, by paired lower bound of their entry (check split, CLI counts)
with open(f"{tables}/level_holdup_findings.tsv", "w") as f:
    f.write("pack_level\tkind\tpaired_lb_bin\tentries_firing\tper_1000_human\tper_1000_model\tshare_of_level_human\tshare_of_level_model\n")
    hw, mw = GW[HC].sum(), GW[MC].sum()
    for lv in ("error", "warning", "info"):
        s0 = lev == lv
        th = chk4_cli[s0][:, HC].sum(); tm = chk4_cli[s0][:, MC].sum()
        for kd in ("word", "phrase", "skeleton", "regex"):
            for b in ("lb>=8", "2<=lb<8", "1<=lb<2", "lb<1"):
                s = s0 & (KIND == kd) & (B == b)
                h = chk4_cli[s][:, HC].sum(); mo = chk4_cli[s][:, MC].sum()
                fires = int((s & (chk4_cli.sum(1) > 0)).sum())
                if fires:
                    f.write(f"{lv}\t{kd}\t{b}\t{fires}\t{per_k(h, hw):.2f}\t{per_k(mo, mw):.2f}\t{100 * h / max(th, 1):.1f}%\t{100 * mo / max(tm, 1):.1f}%\n")

# ---------------------------------------------------------------- 2. curves
RANKINGS = ["pack_lb", "lb", "lb_docs30", "lb_docs100", "lb_doc", "lb_docs30_shared", "lb_docs30_noskel",
            "pack_veto_ub2", "pack_cap_ub", "pack_cap_rr20", "pack_cap_ub_noskel", "pack_cap_ub_fams2", "pack_cap_ub_noskel_fams2"]
DESC = {
    "pack_lb": "original pack lb (log2), all entries, as a baseline ordering",
    "lb": "paired lower bound of the rate ratio (MH over 14 strata), entries with lb > 1",
    "lb_docs30": "same, entries found in at least 30 model documents (estimate split, about 0.07% of them)",
    "lb_docs100": "same, entries found in at least 100 model documents (about 0.23%)",
    "lb_doc": "paired lower bound of the document-level risk ratio (does a document contain it), lb > 1",
    "lb_docs30_shared": "lb, at least 30 model documents, lb >= 2 in at least two model families, model rate higher in at least 3/4 of the strata where seen (and seen in 3 or more)",
    "lb_docs30_noskel": "lb_docs30 without sentence skeletons",
    "pack_veto_ub2": "original pack lb, entries whose paired upper bound is below 2 removed",
    "pack_cap_ub": "min(original pack lb, log2 of the paired upper bound): the pack ranks, the paired data caps",
    "pack_cap_rr20": "min(original pack lb, log2 of the paired rate ratio) for entries seen 20 times or more in paired text, else the pack lb",
    "pack_cap_ub_noskel": "pack_cap_ub without sentence skeletons",
    "pack_cap_ub_fams2": "pack_cap_ub, only entries the pack found in two or more model families (regex rules kept)",
    "pack_cap_ub_noskel_fams2": "pack_cap_ub_fams2 without sentence skeletons",
}
UB = rr ** 2 / np.maximum(lb, 1e-12)
P = cols["pack_lb_log2"]
CAP_UB = np.minimum(P, np.log2(UB))
score_of = {"pack_veto_ub2": P, "pack_cap_ub": CAP_UB, "pack_cap_ub_noskel": CAP_UB, "pack_cap_ub_fams2": CAP_UB, "pack_cap_ub_noskel_fams2": CAP_UB,
            "pack_cap_rr20": np.where(cols["M_occ"] + cols["H_occ"] >= 20, np.minimum(P, np.log2(rr)), P),
            "pack_lb": cols["pack_lb_log2"], "lb": lb, "lb_docs30": lb, "lb_docs100": lb, "lb_doc": cols["lb_doc"],
            "lb_docs30_shared": lb, "lb_docs30_noskel": lb}
TARGETS = [6.0, 5.0, 3.0, 2.5, 1.5]
curve_rows, point_rows = [], []
cut_cols = "rank\tid\trule\tkey\tscore\tlb\trr\tM_docs\tH_docs\tchk_H\tchk_M\tcum_H_per_1000\tcum_M_per_1000\tcum_llmtrace_H\tcum_llmtrace_M\n"
surv_skel = None
for name in RANKINGS:
    order = np.loadtxt(f"{work}/rank_{name}.txt", dtype=np.int64, ndmin=1)
    c4 = chk4[order].copy()
    tpl = {}
    for fn in glob.glob(f"{work}/curves/{name}.*.tsv"):
        for line in open(fn):
            if line.strip():
                p = line.split()
                k = int(p[0])
                tpl[k] = tpl.get(k, np.zeros(NG)) + np.array([float(x) for x in p[1:1 + NG]])
    is_t = KIND[order] == "skeleton"
    c4[is_t] = 0
    for j in np.nonzero(is_t)[0]:
        if order[j] in tpl:
            c4[j] = tpl[order[j]]
    cum = np.cumsum(c4, axis=0)
    H = per_k(cum[:, HC].sum(1), GW[HC].sum()); Mo = per_k(cum[:, MC].sum(1), GW[MC].sum())
    Hl = per_k(cum[:, 0], GW[0]); Ml = per_k(cum[:, 1], GW[1])
    Hh = per_k(cum[:, [2, 4]].sum(1), GW[[2, 4]].sum()); Mh = per_k(cum[:, [3, 5]].sum(1), GW[[3, 5]].sum())
    Hu = per_k(cum[:, 4], GW[4]); Mu = per_k(cum[:, 5], GW[5])
    Hc = per_k(cum[:, 6], GW[6]); Mc = per_k(cum[:, 7], GW[7])
    # three corpora weighted equally: cleaned LLMTrace, HAP-E openings the build never saw, Claude corpus
    He = (Hl + Hu + Hc) / 3; Me = (Ml + Mu + Mc) / 3
    sc = score_of[name][order]
    # curve sampled at log-spaced cuts plus every 1% step of human rate up to 70
    K = len(order)
    picks = set(np.unique(np.round(np.logspace(0, np.log10(K), 400)).astype(int) - 1))
    for lim in np.arange(0.25, 70.01, 0.25):
        j = np.searchsorted(H, lim, side="right") - 1
        if 0 <= j < K:
            picks.add(int(j))
    for j in sorted(picks):
        curve_rows.append((name, j + 1, sc[j], H[j], Mo[j], Hl[j], Ml[j], Hh[j], Mh[j], Hu[j], Mu[j], Hc[j], Mc[j], He[j], Me[j]))
    # points
    for basis, hv in (("pooled", H), ("llmtrace", Hl), ("hape_unseen", Hu), ("claude", Hc), ("eq3", He)):
        for tgt in TARGETS:
            j = np.searchsorted(hv, tgt, side="right") - 1
            if j < 0:
                continue
            sel = order[: j + 1]
            comp = {}
            for kd in ("word", "phrase", "skeleton", "regex"):
                s = KIND[sel] == kd
                comp[kd] = (c4[: j + 1][s][:, MC].sum(), c4[: j + 1][s][:, HC].sum(), int(s.sum()))
            tm = sum(v[0] for v in comp.values()); th = sum(v[1] for v in comp.values())
            point_rows.append([name, basis, tgt, j + 1, sc[j], H[j], Mo[j], Hl[j], Ml[j], Hh[j], Mh[j], Hu[j], Mu[j], Hc[j], Mc[j], He[j], Me[j],
                               Mo[j] / max(Mo[j] + H[j], 1e-9), Ml[j] / max(Ml[j] + Hl[j], 1e-9), Mu[j] / max(Mu[j] + Hu[j], 1e-9),
                               Mc[j] / max(Mc[j] + Hc[j], 1e-9), Me[j] / max(Me[j] + He[j], 1e-9)]
                              + [comp[k][2] for k in ("word", "phrase", "skeleton", "regex")]
                              + [f"{100 * comp[k][0] / max(tm, 1):.0f}%" for k in ("word", "phrase", "skeleton", "regex")]
                              + [f"{100 * comp[k][1] / max(th, 1):.0f}%" for k in ("word", "phrase", "skeleton", "regex")])
            if name == "lb_docs30" and basis == "pooled" and tgt == 3.0:
                surv_skel = [(order[i], c4[i]) for i in range(j + 1) if KIND[order[i]] == "skeleton"]
                surv_cut = j + 1
    # full cut list up to 20 human findings per 1000 words
    stop = min(K, int(np.searchsorted(H, 20.0, side="right")) + 1)
    with open(f"{tables}/cut_{name}.tsv", "w", encoding="utf-8") as f:
        f.write(cut_cols)
        for j in range(stop):
            i = order[j]
            f.write(f"{j + 1}\t{i}\t{cols['rule'][i]}\t{cols['key'][i]}\t{sc[j]:.4g}\t{lb[i]:.4g}\t{rr[i]:.4g}\t{int(cols['M_docs'][i])}\t"
                    f"{int(cols['H_docs'][i])}\t{int(c4[j, HC].sum())}\t{int(c4[j, MC].sum())}\t{H[j]:.3f}\t{Mo[j]:.3f}\t{Hl[j]:.3f}\t{Ml[j]:.3f}\n")
    log("curve", name, "K", K)

with open(f"{tables}/curves.tsv", "w") as f:
    f.write("ranking\tcut_entries\tscore_at_cut\tH_per_1000\tM_per_1000\tllmtrace_H\tllmtrace_M\thape_H\thape_M\thape_unseen_H\thape_unseen_M\tclaude_H\tclaude_M\teq3_H\teq3_M\n")
    for r in curve_rows:
        f.write("%s\t%d\t%.4g" % r[:3] + "".join("\t%.3f" % x for x in r[3:]) + "\n")
with open(f"{tables}/curve_points.tsv", "w") as f:
    f.write("ranking\tcut_on\ttarget_H\tentries\tscore_at_cut\tH_per_1000\tM_per_1000\tllmtrace_H\tllmtrace_M\thape_H\thape_M\t"
            "hape_unseen_H\thape_unseen_M\tclaude_H\tclaude_M\teq3_H\teq3_M\tprecision_pooled\tprecision_llmtrace\tprecision_hape_unseen\tprecision_claude\tprecision_eq3\tn_word\tn_phrase\tn_skeleton\tn_regex\t"
            "M_share_word\tM_share_phrase\tM_share_skeleton\tM_share_regex\tH_share_word\tH_share_phrase\tH_share_skeleton\tH_share_regex\n")
    for r in point_rows:
        f.write("\t".join(f"{x:.4g}" if isinstance(x, (float, np.floating)) else str(x) for x in r) + "\n")
with open(f"{tables}/rankings.tsv", "w") as f:
    f.write("ranking\tdefinition\n")
    for k, v in DESC.items():
        f.write(f"{k}\t{v}\n")

# ---------------------------------------------------------------- 3. skeletons that survive
with open(f"{tables}/skeletons_surviving.tsv", "w", encoding="utf-8") as f:
    f.write(f"# skeletons inside the lb_docs30 cut at 3 human error findings per 1000 words (pooled check split, {surv_cut} entries)\n")
    f.write("id\tkey\tpack_level\tpack_ratio\trr\tlb\tlb_doc\tM_docs\tH_docs\tM_doc_share\tH_doc_share\tfam_lb2\ttop_fam\tchk_kept_H\tchk_kept_M\n")
    for i, c in surv_skel:
        f.write(f"{i}\t{cols['key'][i]}\t{cols['pack_level'][i]}\t{cols['pack_ratio'][i]:.4g}\t{rr[i]:.4g}\t{lb[i]:.4g}\t{cols['lb_doc'][i]:.4g}\t"
                f"{int(cols['M_docs'][i])}\t{int(cols['H_docs'][i])}\t{cols['M_doc_share'][i]:.4g}\t{cols['H_doc_share'][i]:.4g}\t"
                f"{int(cols['fam_lb2'][i])}\t{cols['top_fam'][i]}\t{int(c[HC].sum())}\t{int(c[MC].sum())}\n")

# ---------------------------------------------------------------- 4. regex rules per type of text (estimate and check splits)
tw = {}
for t in types:
    for s in (0, 1):
        sel = d_meas & (d_type == t) & (d_side == s)
        tw[(t, s)] = (d_words[sel].sum(), sel.sum())
pres = {}
with open(f"{tables}/regex_by_type.tsv", "w") as f:
    f.write("rule\tpack_level\tpack_ratio\tpaired_rr\tpaired_lb\tstratum\tM_occ\tH_occ\tM_per_1000\tH_per_1000\tratio\tM_doc_share\tH_doc_share\n")
    me = mr & d_meas[rdoc]
    for i in REGEX:
        s = me & (rk == i)
        occ = np.bincount(d_t[rdoc[s]] * 2 + d_side[rdoc[s]], weights=use[s], minlength=len(types) * 2).reshape(-1, 2)
        dcs = np.bincount(d_t[rdoc[s]] * 2 + d_side[rdoc[s]], weights=(use[s] > 0), minlength=len(types) * 2).reshape(-1, 2)
        rows = [("ALL", occ[:, 1].sum(), occ[:, 0].sum(), sum(tw[(t, 1)][0] for t in types), sum(tw[(t, 0)][0] for t in types),
                 dcs[:, 1].sum() / sum(tw[(t, 1)][1] for t in types), dcs[:, 0].sum() / sum(tw[(t, 0)][1] for t in types))]
        for ti, t in enumerate(types):
            if tw[(t, 0)][0] + tw[(t, 1)][0] == 0:
                continue
            rows.append((t, occ[ti, 1], occ[ti, 0], tw[(t, 1)][0], tw[(t, 0)][0], dcs[ti, 1] / max(tw[(t, 1)][1], 1), dcs[ti, 0] / max(tw[(t, 0)][1], 1)))
        for st, mo, h, mw, hw, ms, hs in rows:
            ratio = ((mo + 0.5) / mw) / ((h + 0.5) / hw) if mw and hw else float("nan")
            f.write(f"{cols['key'][i]}\t{cols['pack_level'][i]}\t{cols['pack_ratio'][i]:.4g}\t{rr[i]:.4g}\t{lb[i]:.4g}\t{st}\t{int(mo)}\t{int(h)}\t"
                    f"{per_k(mo, mw):.3f}\t{per_k(h, hw):.3f}\t{ratio:.3g}\t{ms:.4f}\t{hs:.4f}\n")

# ---------------------------------------------------------------- 5. strongest survivors and worst errors
fam_cols = None
fam = {}
with gzip.open(f"{tables}/family_ratios.tsv.gz", "rt", encoding="utf-8") as f:
    rd = csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE)
    fh = next(rd)
    names = [h[:-3] for h in fh if h.endswith("_rr")]
    for r in rd:
        d = dict(zip(fh, r))
        fam[int(d["id"])] = ", ".join(f"{n} {float(d[n + '_rr']):.3g}" for n in names if int(d[n + "_occ"]) >= 5)
order = np.loadtxt(f"{work}/rank_lb_docs30.txt", dtype=np.int64, ndmin=1)
chk_ok = cols["chk_lb"] > 1
top = [i for i in order if chk_ok[i]][:200]
ub = rr ** 2 / np.maximum(lb, 1e-12)  # one-sided 95% upper bound (symmetric on the log scale)
cand = np.nonzero(err & (hocc >= 10))[0]
worst = cand[np.lexsort((-hocc[cand], ub[cand]))][:100]
ex_path = f"{work}/examples.tsv"
examples = {}
if os.path.exists(ex_path):
    with open(ex_path, encoding="utf-8") as f:
        for line in f:
            p = line.rstrip("\n").split("\t")
            examples.setdefault((int(p[0]), p[1]), []).append(f"[{p[2]}] {p[3]}")
else:
    with open(f"{work}/example_keys.tsv", "w") as f:
        for i in top:
            f.write(f"{i}\tM\n")
        for i in worst:
            f.write(f"{i}\tH\n")
    log("example_keys.tsv written; run examples.ts and then report.py again")


def ex(i, side, n):
    xs = examples.get((int(i), side), [])
    return (xs + [""] * n)[:n]


with open(f"{tables}/top200.tsv", "w", encoding="utf-8") as f:
    f.write("# lb_docs30 ranking (estimate split), first 200 entries whose check-split lower bound is also above 1\n")
    f.write("rank\tid\trule\tkey\tpack_level\tpack_ratio\trr\tlb\tchk_rr\tchk_lb\tM_docs\tH_docs\tM_doc_share\tH_doc_share\tstrata_higher\tstrata_seen\tfam_lb2\tfamily_rr\tmodel_example_1\tmodel_example_2\n")
    for n, i in enumerate(top, 1):
        e = ex(i, "M", 2)
        f.write(f"{n}\t{i}\t{cols['rule'][i]}\t{cols['key'][i]}\t{cols['pack_level'][i]}\t{cols['pack_ratio'][i]:.4g}\t{rr[i]:.4g}\t{lb[i]:.4g}\t"
                f"{cols['chk_rr'][i]:.4g}\t{cols['chk_lb'][i]:.4g}\t{int(cols['M_docs'][i])}\t{int(cols['H_docs'][i])}\t{cols['M_doc_share'][i]:.4f}\t"
                f"{cols['H_doc_share'][i]:.4f}\t{int(cols['strata_higher'][i])}\t{int(cols['strata_seen'][i])}\t{int(cols['fam_lb2'][i])}\t{fam.get(int(i), '')}\t{e[0]}\t{e[1]}\n")
with open(f"{tables}/worst100_errors.tsv", "w", encoding="utf-8") as f:
    f.write("# error-level entries of the original pack seen at least 10 times in paired human text, lowest paired upper bound first\n")
    f.write("n\tid\trule\tkey\tpack_ratio\tpack_lb_log2\tpack_fams\trr\tlb\tub\tM_occ\tH_occ\tM_per_1000\tH_per_1000\tchk_rr\tchk_H\thuman_example\n")
    for n, i in enumerate(worst, 1):
        f.write(f"{n}\t{i}\t{cols['rule'][i]}\t{cols['key'][i]}\t{cols['pack_ratio'][i]:.4g}\t{cols['pack_lb_log2'][i]:.3g}\t{int(cols['pack_fams'][i])}\t"
                f"{rr[i]:.3g}\t{lb[i]:.3g}\t{ub[i]:.3g}\t{int(mocc[i])}\t{int(hocc[i])}\t{cols['M_perK'][i]:.4f}\t{cols['H_perK'][i]:.4f}\t"
                f"{cols['chk_rr'][i]:.3g}\t{int(cols['chk_H_occ'][i])}\t{ex(i, 'H', 1)[0]}\n")
log("done")
