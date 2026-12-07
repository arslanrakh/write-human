"""Regex rules on the tweets (human 2026, ai_opus_std, ai_opus_casual): matches per 1000 words and share of posts.

uv run --with numpy python -I regex_tweets.py <docs.jsonl> <p1 dir> <out.tsv>
"""
import glob
import json
import sys

import numpy as np

docs_path, p1, out = sys.argv[1:4]
meta = [json.loads(l) for l in open(docs_path, encoding="utf-8")]
keys = [l.rstrip("\n").split("\t") for l in list(open(f"{p1}/keys.tsv"))[1:]]
regex = {int(i): k for i, r, k in keys if r == "regex"}
words = np.zeros(len(meta))
for f in glob.glob(f"{p1}/docs.*.tsv"):
    a = np.loadtxt(f, dtype=np.int64, skiprows=1, ndmin=2)
    words[a[:, 0]] = a[:, 1]
recs = np.concatenate([np.fromfile(f, dtype=np.int32).reshape(-1, 4) for f in sorted(glob.glob(f"{p1}/rec.*.bin"))])
recs = recs[np.isin(recs[:, 1], list(regex))]
src = np.array([d["model"] if d["corpus"] == "tweets" else "" for d in meta], object)
with open(out, "w") as f:
    f.write("rule\tsource\tposts\twords\tmatches\tper_1000\tshare_of_posts\n")
    for k, rule in regex.items():
        r = recs[recs[:, 1] == k]
        for s in ("human", "ai_opus_std", "ai_opus_casual"):
            dm = src == s
            m = dm[r[:, 0]]
            f.write(f"{rule}\t{s}\t{dm.sum()}\t{int(words[dm].sum())}\t{int(r[m, 2].sum())}\t{1000 * r[m, 2].sum() / words[dm].sum():.2f}\t{len(set(r[m, 0])) / dm.sum():.3f}\n")
print(open(out).read())
