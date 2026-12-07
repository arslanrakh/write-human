"""What the new units add: error and warning findings per 1000 words with and without them (newcount.ts outputs).

python3 -I newadd.py <docs.jsonl> <out.tsv> <label>=<newcount tsv> ...
The first file is the baseline (pack entries only).
"""
import json
import sys

docs_path, out_path = sys.argv[1:3]
runs = [a.split("=", 1) for a in sys.argv[3:]]
meta = [json.loads(l) for l in open(docs_path, encoding="utf-8")]
for d in meta:
    d.pop("text")
data = {}
for label, path in runs:
    t = {}
    for line in list(open(path))[1:]:
        doc, w, e, wa = map(int, line.split())
        t[doc] = (w, e, wa)
    data[label] = t


def groups(d):
    c, s, m, k = d["corpus"], d["side"], d["model"], d["stype"]
    out = []
    if c == "claude":
        for split in ("all", d["split"]):
            if s == "M":
                out += [f"claude {split} {k} {m}", f"claude {split} {k} all models", f"claude {split} all {m}", f"claude {split} all all models"]
            else:
                out += [f"claude {split} {k} human anchors (all)", f"claude {split} all human anchors (all)"]
                if d.get("paired"):
                    out += [f"claude {split} {k} human anchors of pairs", f"claude {split} all human anchors of pairs"]
    elif c == "tweets":
        out.append(f"tweets {m}")
    elif d["split"] == "chk":
        if c == "llmtrace":
            out.append(f"check llmtrace {'model' if s == 'M' else 'human'}")
        elif c == "hape" and not d["hape_build"]:
            out.append(f"check hape_unseen {'model' if s == 'M' else 'human'}")
    return out


acc = {}
for i, d in enumerate(meta):
    for g in groups(d):
        a = acc.setdefault(g, {"docs": 0, **{lb: [0, 0, 0] for lb, _ in runs}})
        a["docs"] += 1
        for lb, _ in runs:
            w, e, wa = data[lb][i]
            a[lb][0] += w; a[lb][1] += e; a[lb][2] += wa
with open(out_path, "w") as f:
    f.write("group\tdocs\twords\t" + "\t".join(f"error_{lb}\twarning_{lb}" for lb, _ in runs) + "\n")
    for g in sorted(acc):
        a = acc[g]
        w = a[runs[0][0]][0]
        f.write(f"{g}\t{a['docs']}\t{w}\t" + "\t".join(f"{1000 * a[lb][1] / max(w, 1):.2f}\t{1000 * a[lb][2] / max(w, 1):.2f}" for lb, _ in runs) + "\n")
print(open(out_path).read())
