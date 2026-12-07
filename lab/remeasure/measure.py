"""Pass 1 analysis: paired rate ratios for every pack entry, and the rankings for the curves.

uv run --with numpy python -I measure.py <docs.jsonl> <p1 dir> <pack en.json> <tables dir> <work dir>

Counts per key (see collect.ts): lexical entries use the count the CLI reports (after its per-document filters),
skeletons and regex rules the raw count. Estimates come from the "est" split, the "chk" columns from the check
split. Rate ratios are model rate / human rate.

  rr, lb        Mantel-Haenszel rate ratio over the 14 strata (corpus x type of text) and its one-sided 95% lower
                bound (Greenland-Robins variance). One pseudo-stratum adds one event split by exposure, so that a
                key never seen gets rr = 1 and a wide interval instead of 0/0.
  rr_topic,     the same with every topic (LLMTrace topic_id, HAP-E opening) as its own stratum: the strictly
  lb_topic      paired version
  rr_doc,       Mantel-Haenszel risk ratio of "the document contains the key", model vs human, over the 14 strata;
  lb_doc        robust to one document repeating a key many times
  fam_*         the same rate ratio per model family (model side = that family's documents only)
"""
import collections
import glob
import json
import math
import sys

import numpy as np

Z = 1.645

docs_path, p1, pack_path, tables, work = sys.argv[1:6]


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ---------------------------------------------------------------- documents
meta = [json.loads(l) for l in open(docs_path, encoding="utf-8")]
for d in meta:
    d.pop("text")
ND = len(meta)
strata = sorted({f"{d['corpus']}:{d['stype']}" for d in meta})  # tweets get a stratum but no est/chk documents
fams = sorted({d["family"] for d in meta if d["side"] == "M" and d["split"] != "aside"})
NS, NF = len(strata), len(fams)
d_side = np.array([1 if d["side"] == "M" else 0 for d in meta], np.int64)
d_str = np.array([strata.index(f"{d['corpus']}:{d['stype']}") for d in meta], np.int64)
d_chk = np.array([d["split"] == "chk" for d in meta])
d_est = np.array([d["split"] == "est" for d in meta])  # documents set aside (tweets) are in neither
d_fam = np.array([fams.index(d["family"]) if d["side"] == "M" and d["family"] in fams else -1 for d in meta], np.int64)
topics = {}
d_top = np.array([topics.setdefault(f"{d['corpus']}:{d['topic']}", len(topics)) for d in meta], np.int64)
d_hape = np.array([d["corpus"] == "hape" for d in meta])
d_build = np.array([bool(d["hape_build"]) for d in meta])
d_words = np.zeros(ND, np.int64)
d_sents = np.zeros(ND, np.int64)
for f in glob.glob(f"{p1}/docs.*.tsv"):
    a = np.loadtxt(f, dtype=np.int64, skiprows=1, ndmin=2)
    d_words[a[:, 0]] = a[:, 1]
    d_sents[a[:, 0]] = a[:, 2]
log("docs", ND, "strata", NS, "families", fams)

# ---------------------------------------------------------------- keys
key_rule, key_text = [], []
with open(f"{p1}/keys.tsv", encoding="utf-8") as f:
    next(f)
    for line in f:
        i, rule, k = line.rstrip("\n").split("\t", 2)
        key_rule.append(rule)
        key_text.append(k)
NK = len(key_rule)
pack = json.load(open(pack_path, encoding="utf-8"))
k_kind = np.array([{"lex.word": 0, "lex.phrase": 1, "tpl": 2, "regex": 3}[r] for r in key_rule], np.int8)
KINDS = ["word", "phrase", "skeleton", "regex"]
pk_ratio = np.zeros(NK); pk_lb = np.zeros(NK); pk_fams = np.zeros(NK, np.int64); pk_perM = np.full(NK, np.nan)
pk_level = np.empty(NK, object)


def sev_by_lb(lb, f):
    s = "error" if lb >= 3 else "warning" if lb >= 2 else "info"
    return "warning" if s == "error" and f < 2 else s


for i in range(NK):
    r, k = key_rule[i], key_text[i]
    if r.startswith("lex"):
        e = pack["units"][k]
        pk_ratio[i], pk_lb[i], pk_fams[i], pk_perM[i] = e["ratio"], e["lb"], e.get("fams", 2), e["perM_H"]
        frequent = e["perM_H"] >= 300 and e["ratio"] < 8
        pk_level[i] = "info" if frequent else sev_by_lb(e["lb"], e.get("fams", 2))
    elif r == "tpl":
        e = pack["templates"][k]
        pk_ratio[i], pk_lb[i], pk_fams[i] = e["ratio"], e["lb"], e.get("fams", 2)
        pk_level[i] = sev_by_lb(e["lb"], e.get("fams", 2))
    else:
        e = pack["patterns"].get(k)
        if e:
            x = e["ratio"]
            pk_ratio[i], pk_lb[i], pk_perM[i] = x, math.log2(max(x, 1e-9)), e["perK_H"] * 1000
            pk_level[i] = "error" if x >= 8 else "warning" if x >= 3 else "info" if x >= 1.5 else "silent"
        else:
            pk_level[i] = "unmeasured"
del pack

# ---------------------------------------------------------------- records
recs = np.concatenate([np.fromfile(f, dtype=np.int32).reshape(-1, 4) for f in sorted(glob.glob(f"{p1}/rec.*.bin"))])
r_doc = recs[:, 0].astype(np.int64); r_key = recs[:, 1].astype(np.int64)
r_raw = recs[:, 2].astype(np.float64); r_cli = recs[:, 3].astype(np.float64)
del recs
r_cnt = np.where(k_kind[r_key] <= 1, r_cli, r_raw)  # the count an entry is judged on
log("records", len(r_doc))


def bc(idx, w, n):
    return np.bincount(idx, weights=w, minlength=n)


def words_by(mask_docs, groups, ng):
    return bc(groups[mask_docs], d_words[mask_docs].astype(np.float64), ng)


def mh(A, B, Mw, Hw, risk=False):
    """Mantel-Haenszel ratio over strata (columns). A, B: model and human counts (keys x strata); Mw, Hw:
    model and human exposure per stratum (words, or documents when risk=True). Returns rr, lower bound."""
    T = Mw + Hw
    ok = (Mw > 0) & (Hw > 0)
    Tz = np.where(ok, T, 1.0)
    wR = np.where(ok, Hw / Tz, 0.0); wS = np.where(ok, Mw / Tz, 0.0); wV = np.where(ok, Mw * Hw / Tz ** 2, 0.0)
    R = A @ wR; S = B @ wS
    if risk:
        V = (A + B) @ wV - ((A * B) @ np.where(ok, 1 / Tz, 0.0))
    else:
        V = (A + B) @ wV
    Mp, Hp = Mw[ok].sum(), Hw[ok].sum(); Tp = Mp + Hp
    a0, b0 = Mp / Tp, Hp / Tp
    R = R + a0 * Hp / Tp; S = S + b0 * Mp / Tp; V = V + (a0 + b0) * Mp * Hp / Tp ** 2
    V = np.maximum(V, 1e-12)
    rr = R / S
    se = np.sqrt(V / (R * S))
    return rr, np.exp(np.log(rr) - Z * se)


def side_table(mask_rec, w, groups_of_doc, ng):
    """keys x groups x 2 sides of summed w."""
    d = r_doc[mask_rec]
    idx = (r_key[mask_rec] * ng + groups_of_doc[d]) * 2 + d_side[d]
    return bc(idx, w[mask_rec], NK * ng * 2).reshape(NK, ng, 2)


out = {}
for split, smask in (("est", d_est), ("chk", d_chk)):
    rm = smask[r_doc]
    occ = side_table(rm, r_cnt, d_str, NS)
    pres = side_table(rm, (r_cnt > 0).astype(np.float64), d_str, NS)
    Mw = words_by(smask & (d_side == 1), d_str, NS); Hw = words_by(smask & (d_side == 0), d_str, NS)
    Md = bc(d_str[smask & (d_side == 1)], None, NS).astype(float); Hd = bc(d_str[smask & (d_side == 0)], None, NS).astype(float)
    rr, lb = mh(occ[:, :, 1], occ[:, :, 0], Mw, Hw)
    o = {"rr": rr, "lb": lb, "M_occ": occ[:, :, 1].sum(1), "H_occ": occ[:, :, 0].sum(1),
         "M_docs": pres[:, :, 1].sum(1), "H_docs": pres[:, :, 0].sum(1),
         "M_words": Mw.sum(), "H_words": Hw.sum(), "M_ndocs": Md.sum(), "H_ndocs": Hd.sum(),
         "occ": occ, "pres": pres, "Mw": Mw, "Hw": Hw, "Md": Md, "Hd": Hd}
    o["rr_doc"], o["lb_doc"] = mh(pres[:, :, 1], pres[:, :, 0], Md, Hd, risk=True)
    seen = (occ[:, :, 0] + occ[:, :, 1]) > 0
    higher = seen & (occ[:, :, 1] / np.maximum(Mw, 1) > occ[:, :, 0] / np.maximum(Hw, 1))
    o["strata_seen"], o["strata_higher"] = seen.sum(1), higher.sum(1)
    out[split] = o
    log(split, "model words", Mw.sum(), "human words", Hw.sum())
E, C = out["est"], out["chk"]

# topic-level MH (est split), sparse
est_docs = d_est
NT = len(topics)
tM = words_by(est_docs & (d_side == 1), d_top, NT); tH = words_by(est_docs & (d_side == 0), d_top, NT)
tT = tM + tH
okT = (tM > 0) & (tH > 0)
rm = est_docs[r_doc]
t = d_top[r_doc[rm]]; s = d_side[r_doc[rm]]; c = r_cnt[rm]; k = r_key[rm]
w_ok = okT[t]
tTz = np.where(okT, tT, 1.0)
R = bc(k, np.where(w_ok & (s == 1), c * tH[t] / tTz[t], 0.0), NK)
S = bc(k, np.where(w_ok & (s == 0), c * tM[t] / tTz[t], 0.0), NK)
V = bc(k, np.where(w_ok, c * tM[t] * tH[t] / tTz[t] ** 2, 0.0), NK)
Mp, Hp = tM[okT].sum(), tH[okT].sum(); Tp = Mp + Hp
a0, b0 = Mp / Tp, Hp / Tp
R += a0 * Hp / Tp; S += b0 * Mp / Tp; V += (a0 + b0) * Mp * Hp / Tp ** 2
E["rr_topic"] = R / S
E["lb_topic"] = np.exp(np.log(R / S) - Z * np.sqrt(V / (R * S)))
del t, s, c, k, rm

# per family (est split): model side = the family's documents, human side = all human documents of the stratum
fam_rr = np.zeros((NK, NF)); fam_lb = np.zeros((NK, NF)); fam_occ = np.zeros((NK, NF)); fam_words = np.zeros(NF)
rm_est = est_docs[r_doc]
for fi, fam in enumerate(fams):
    dm = est_docs & (d_fam == fi)
    rm = rm_est & (d_fam[r_doc] == fi)
    A = bc(r_key[rm] * NS + d_str[r_doc[rm]], r_cnt[rm], NK * NS).reshape(NK, NS)
    Mw = words_by(dm, d_str, NS)
    fam_rr[:, fi], fam_lb[:, fi] = mh(A, E["occ"][:, :, 0], Mw, E["Hw"])
    fam_occ[:, fi] = A.sum(1)
    fam_words[fi] = Mw.sum()
    log("family", fam, "words", Mw.sum())
E["fam_lb2"] = (fam_lb >= 2).sum(1)
E["fam_lb1"] = (fam_lb >= 1).sum(1)
E["fam_seen"] = (fam_occ >= 5).sum(1)
top = np.argmax(np.where(fam_occ >= 5, fam_rr, -1), axis=1)
E["top_fam"] = np.array([fams[i] for i in top], object)
E["top_fam_rr"] = fam_rr[np.arange(NK), top]
# share of model occurrences from the top family, relative to its share of model words
E["top_fam_share"] = fam_occ[np.arange(NK), top] / np.maximum(E["M_occ"], 1e-9)

# HAP-E: seeds the original build counted vs seeds it never saw (both splits), pooled rate ratio
hb = {}
for name, dm in (("build", d_hape & d_build), ("clean", d_hape & ~d_build)):
    rm = dm[r_doc]
    occ = bc(r_key[rm] * 2 + d_side[r_doc[rm]], r_cnt[rm], NK * 2).reshape(NK, 2)
    Mw = d_words[dm & (d_side == 1)].sum(); Hw = d_words[dm & (d_side == 0)].sum()
    hb[name] = ((occ[:, 1] + 0.5) / Mw) / ((occ[:, 0] + 0.5) / Hw)
    hb[name + "_M"] = occ[:, 1]
    hb[name + "_H"] = occ[:, 0]

# ---------------------------------------------------------------- tables
def fmt(x):
    if isinstance(x, (float, np.floating)):
        if np.isnan(x):
            return ""
        return f"{x:.4g}"
    return str(x)


cols = ["id", "rule", "key", "pack_level", "pack_ratio", "pack_lb_log2", "pack_fams", "pack_perM_H",
        "M_occ", "H_occ", "M_docs", "H_docs", "M_doc_share", "H_doc_share",
        "M_perK", "H_perK", "rr", "lb", "rr_topic", "lb_topic", "rr_doc", "lb_doc",
        "strata_higher", "strata_seen", "fam_lb2", "fam_lb1", "fam_seen", "top_fam", "top_fam_rr", "top_fam_share",
        "chk_M_occ", "chk_H_occ", "chk_rr", "chk_lb", "hape_build_rr", "hape_clean_rr", "hape_clean_M", "hape_clean_H"]
M_share = E["M_docs"] / E["M_ndocs"]; H_share = E["H_docs"] / E["H_ndocs"]
M_perK = 1000 * E["M_occ"] / E["M_words"]; H_perK = 1000 * E["H_occ"] / E["H_words"]
with open(f"{tables}/entries.tsv", "w", encoding="utf-8") as f:
    f.write("\t".join(cols) + "\n")
    for i in range(NK):
        row = [i, key_rule[i], key_text[i], pk_level[i], pk_ratio[i], pk_lb[i], pk_fams[i], pk_perM[i],
               int(E["M_occ"][i]), int(E["H_occ"][i]), int(E["M_docs"][i]), int(E["H_docs"][i]), M_share[i], H_share[i],
               M_perK[i], H_perK[i], E["rr"][i], E["lb"][i], E["rr_topic"][i], E["lb_topic"][i], E["rr_doc"][i], E["lb_doc"][i],
               int(E["strata_higher"][i]), int(E["strata_seen"][i]), int(E["fam_lb2"][i]), int(E["fam_lb1"][i]), int(E["fam_seen"][i]),
               E["top_fam"][i], E["top_fam_rr"][i], E["top_fam_share"][i],
               int(C["M_occ"][i]), int(C["H_occ"][i]), C["rr"][i], C["lb"][i],
               hb["build"][i], hb["clean"][i], int(hb["clean_M"][i]), int(hb["clean_H"][i])]
        f.write("\t".join(fmt(x) for x in row) + "\n")
log("entries.tsv written")

with open(f"{tables}/strata_words.tsv", "w") as f:
    f.write("split\tstratum\tmodel_words\thuman_words\tmodel_docs\thuman_docs\n")
    for split, o in out.items():
        for si, st in enumerate(strata):
            f.write(f"{split}\t{st}\t{int(o['Mw'][si])}\t{int(o['Hw'][si])}\t{int(o['Md'][si])}\t{int(o['Hd'][si])}\n")
with open(f"{tables}/family_words.tsv", "w") as f:
    f.write("family\tmodels\test_model_words\test_model_docs\n")
    for fi, fam in enumerate(fams):
        models = sorted({d["model"] for d in meta if d["family"] == fam})
        f.write(f"{fam}\t{', '.join(models)}\t{int(fam_words[fi])}\t{int((d_est & (d_fam == fi)).sum())}\n")

# per stratum counts, est split, keys seen at least 5 times in all
import gzip
occ, pres = E["occ"], E["pres"]
keep = np.nonzero((E["M_occ"] + E["H_occ"]) >= 5)[0]
with gzip.open(f"{tables}/strata_counts.tsv.gz", "wt", encoding="utf-8") as f:
    f.write("id\trule\tkey\tstratum\tM_occ\tH_occ\tM_docs\tH_docs\n")
    for i in keep:
        for si in np.nonzero(occ[i, :, 0] + occ[i, :, 1])[0]:
            f.write(f"{i}\t{key_rule[i]}\t{key_text[i]}\t{strata[si]}\t{int(occ[i, si, 1])}\t{int(occ[i, si, 0])}\t{int(pres[i, si, 1])}\t{int(pres[i, si, 0])}\n")
log("strata_counts written")

# per family, keys with at least 20 model occurrences
keep = np.nonzero(E["M_occ"] >= 20)[0]
with gzip.open(f"{tables}/family_ratios.tsv.gz", "wt", encoding="utf-8") as f:
    f.write("id\trule\tkey\t" + "\t".join(f"{fam}_occ\t{fam}_rr\t{fam}_lb" for fam in fams) + "\n")
    for i in keep:
        f.write(f"{i}\t{key_rule[i]}\t{key_text[i]}\t" + "\t".join(f"{int(fam_occ[i, j])}\t{fam_rr[i, j]:.3g}\t{fam_lb[i, j]:.3g}" for j in range(NF)) + "\n")
log("family_ratios written")

# ---------------------------------------------------------------- rankings (est split only)
md = E["M_docs"]
ub = E["rr"] ** 2 / E["lb"]  # one-sided 95% upper bound, symmetric to lb on the log scale
seen20 = (E["M_occ"] + E["H_occ"]) >= 20
consistent = (E["strata_seen"] >= 3) & (E["strata_higher"] >= 0.75 * E["strata_seen"])
rankings = {
    "pack_lb": (np.ones(NK, bool), pk_lb),
    "lb": (E["lb"] > 1, E["lb"]),
    "lb_docs30": ((E["lb"] > 1) & (md >= 30), E["lb"]),
    "lb_docs100": ((E["lb"] > 1) & (md >= 100), E["lb"]),
    "lb_doc": (E["lb_doc"] > 1, E["lb_doc"]),
    "lb_docs30_shared": ((E["lb"] > 1) & (md >= 30) & (E["fam_lb2"] >= 2) & consistent, E["lb"]),
    "lb_docs30_noskel": ((E["lb"] > 1) & (md >= 30) & (k_kind != 2), E["lb"]),
    # the pack's own ordering, corrected by the paired data: the pack's 2.8 billion human words certify that an
    # entry is rare in human text, the paired data certify that it is not a matter of genre
    "pack_veto_ub2": (ub >= 2, pk_lb),
    "pack_cap_ub": (np.ones(NK, bool), np.minimum(pk_lb, np.log2(ub))),
    "pack_cap_rr20": (np.ones(NK, bool), np.where(seen20, np.minimum(pk_lb, np.log2(E["rr"])), pk_lb)),
    "pack_cap_ub_noskel": (k_kind != 2, np.minimum(pk_lb, np.log2(ub))),
    "pack_cap_ub_fams2": ((pk_fams >= 2) | (k_kind == 3), np.minimum(pk_lb, np.log2(ub))),
    "pack_cap_ub_noskel_fams2": (((pk_fams >= 2) & (k_kind != 2)) | (k_kind == 3), np.minimum(pk_lb, np.log2(ub))),
}
for name, (ok, score) in rankings.items():
    ids = np.nonzero(ok)[0]
    ids = ids[np.lexsort((ids, -score[ids]))]
    np.savetxt(f"{work}/rank_{name}.txt", ids, fmt="%d")
    log("ranking", name, len(ids))

# per-key check-split counts for the curves (lexical: CLI count; regex: raw count; skeletons come from curves.ts)
np.save(f"{work}/chk_M_occ.npy", C["M_occ"]); np.save(f"{work}/chk_H_occ.npy", C["H_occ"])
np.save(f"{work}/k_kind.npy", k_kind)
json.dump({"chk_M_words": float(C["M_words"]), "chk_H_words": float(C["H_words"]), "est_M_docs": float(E["M_ndocs"]),
           "est_H_docs": float(E["H_ndocs"]), "est_M_words": float(E["M_words"]), "est_H_words": float(E["H_words"]),
           "strata": strata, "families": fams}, open(f"{work}/measure_meta.json", "w"))
log("done")
