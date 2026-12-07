"""Error-level findings per 1000 words by model family on the check split, for the original error set and for
cuts of rankings without skeletons (their counts need no overlap resolution, so they come straight from pass 1).

uv run --with numpy python -I family_cut.py <docs.jsonl> <p1 dir> <work dir> <tables dir> <ranking>:<cut_entries> ...
"""
import csv
import glob
import json
import sys

import numpy as np

docs_path, p1, work, tables = sys.argv[1:5]
cuts = [a.split(":") for a in sys.argv[5:]]
csv.field_size_limit(1 << 30)
meta = [json.loads(l) for l in open(docs_path, encoding="utf-8")]
for d in meta:
    d.pop("text")
ND = len(meta)
words = np.zeros(ND)
for f in glob.glob(f"{p1}/docs.*.tsv"):
    a = np.loadtxt(f, dtype=np.int64, skiprows=1, ndmin=2)
    words[a[:, 0]] = a[:, 1]
groups = sorted({(d["corpus"], d["family"]) for d in meta})
gid = {g: i for i, g in enumerate(groups)}
d_g = np.array([gid[(d["corpus"], d["family"])] for d in meta])
d_chk = np.array([d["split"] == "chk" for d in meta])
NG = len(groups)
GW = np.bincount(d_g[d_chk], weights=words[d_chk], minlength=NG)
GD = np.bincount(d_g[d_chk], minlength=NG)
lev = []
with open(f"{tables}/entries.tsv", encoding="utf-8") as f:
    for r in csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE):
        lev.append(r["pack_level"])
NK = len(lev)
kind = np.load(f"{work}/k_kind.npy")
recs = np.concatenate([np.fromfile(f, dtype=np.int32).reshape(-1, 4) for f in sorted(glob.glob(f"{p1}/rec.*.bin"))])
m = d_chk[recs[:, 0]]
recs = recs[m]
k = recs[:, 1].astype(np.int64)
g = d_g[recs[:, 0]]
use = np.where(kind[k] <= 1, recs[:, 3], recs[:, 2]).astype(float)
cli = recs[:, 3].astype(float)
sets = [("original error level (CLI counts, skeletons included)", np.array([l == "error" for l in lev]), cli)]
for name, n in cuts:
    order = np.loadtxt(f"{work}/rank_{name}.txt", dtype=np.int64, ndmin=1)[: int(n)]
    s = np.zeros(NK, bool)
    s[order] = True
    assert not (kind[s] == 2).any(), "rankings with skeletons need curves.ts"
    sets.append((f"{name}, first {n} entries", s, use))
with open(f"{tables}/family_at_cut.tsv", "w") as f:
    f.write("set\tcorpus\tfamily\tdocs\twords\terror_per_1000\n")
    for label, s, w in sets:
        sel = s[k]
        c = np.bincount(g[sel], weights=w[sel], minlength=NG)
        for i, (corpus, fam) in enumerate(groups):
            f.write(f"{label}\t{corpus}\t{fam}\t{GD[i]}\t{int(GW[i])}\t{1000 * c[i] / GW[i]:.2f}\n")
print(open(f"{tables}/family_at_cut.tsv").read())
