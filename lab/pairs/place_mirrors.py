"""Copy model texts for one request batch next to their anchors, by the anchor's split.

Usage: python3 -I place_mirrors.py <batch number> <model name> [--root <H>]

Reads   <H>/desk/requests/batch-NN.jsonl (ids, kinds, order) and <H>/desk/out/batch-NN/<id>.md
Writes  <H>/corpus/train/mirrors/<model>/<id>.md   + line in <H>/corpus/train/mirrors.jsonl
        <H>/examiner/held/mirrors/<model>/<id>.md  + line in <H>/examiner/held/mirrors.jsonl
Each mirrors.jsonl line: id, kind, model, batch, position (1-based place in the batch), words.

The split comes from the same hash of the id that built the corpus (and is checked against the train meta), so the
script needs nothing from the held side to decide. Missing and empty files are reported and not placed. A line
already in mirrors.jsonl for the same id and model is not added again; the file copy is refreshed.
Exit code: 0 when every request had a non-empty text, 1 otherwise, 2 on usage errors.
"""
import argparse, json, os, re, shutil, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as c

DEFAULT_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TRAIN_SHARE = 60  # must match assemble.py


def split_of(i):
    return "train" if c.h(i, "split:") % 100 < TRAIN_SHARE else "held"


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("batch", type=int)
    ap.add_argument("model")
    ap.add_argument("--root", default=DEFAULT_ROOT)
    a = ap.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", a.model):
        print(f"bad model name {a.model!r}: use letters, digits, dot, dash, underscore", file=sys.stderr)
        return 2
    H, nn = a.root, f"{a.batch:02d}"
    req_path = f"{H}/desk/requests/batch-{nn}.jsonl"
    if not os.path.exists(req_path):
        print(f"no such batch: {req_path}", file=sys.stderr)
        return 2
    reqs = c.read_jsonl(req_path)
    train_ids = {m["id"] for m in c.read_jsonl(f"{H}/corpus/train/meta.jsonl")}
    roots = {"train": f"{H}/corpus/train", "held": f"{H}/examiner/held"}

    missing, empty, placed, dup = [], [], {"train": 0, "held": 0}, 0
    new_lines = {"train": [], "held": []}
    for pos, r in enumerate(reqs, 1):
        src = f"{H}/desk/out/batch-{nn}/{r['id']}.md"
        if not os.path.exists(src):
            missing.append(r["id"])
            continue
        with open(src, encoding="utf-8") as f:
            text = f.read()
        if not text.strip():
            empty.append(r["id"])
            continue
        s = split_of(r["id"])
        if (r["id"] in train_ids) != (s == "train"):
            print(f"split mismatch for {r['id']}: hash says {s}", file=sys.stderr)
            return 2
        d = f"{roots[s]}/mirrors/{a.model}"
        os.makedirs(d, exist_ok=True)
        shutil.copyfile(src, f"{d}/{r['id']}.md")
        new_lines[s].append({"id": r["id"], "kind": r["kind"], "model": a.model, "batch": a.batch, "position": pos,
                             "words": len(c.words(text))})
        placed[s] += 1

    for s, lines in new_lines.items():
        if not lines:
            continue
        path = f"{roots[s]}/mirrors.jsonl"
        have = set()
        if os.path.exists(path):
            have = {(x["id"], x["model"]) for x in c.read_jsonl(path)}
        with open(path, "a", encoding="utf-8") as f:
            for x in lines:
                if (x["id"], x["model"]) in have:
                    dup += 1
                    continue
                f.write(json.dumps(x, ensure_ascii=False) + "\n")

    total = placed["train"] + placed["held"]
    print(f"batch {nn}, model {a.model}: {len(reqs)} requests, {total} placed, "
          f"{len(missing)} missing, {len(empty)} empty, {dup} already listed")
    for i in missing:
        print(f"  missing: desk/out/batch-{nn}/{i}.md")
    for i in empty:
        print(f"  empty:   desk/out/batch-{nn}/{i}.md")
    return 0 if not missing and not empty else 1


if __name__ == "__main__":
    sys.exit(main())
