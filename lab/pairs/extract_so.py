"""Stack Overflow answers (mikex86/stackoverflow-posts, Markdown bodies) -> answer candidates.

An answer is kept when it and its question were created and last edited before the cutoff, the question is in the
same shard, the answer has a positive score and 120 to 560 words of prose (the final range is applied later).

Usage: uv run --with pyarrow python -I extract_so.py <out.jsonl> <shard.parquet> [...]
"""
import os, sys

import pyarrow.parquet as pq

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as c

COLS = ["Id", "PostTypeId", "ParentId", "Score", "Body", "Title", "CreationDate", "LastEditDate", "OwnerUserId", "Tags",
        "AcceptedAnswerId"]


def before(d):
    return d is None or str(d)[:10] < c.CUTOFF


def main(out, *shards):
    rows = []
    for path in shards:
        t = pq.read_table(path, columns=COLS).to_pylist()
        qs = {r["Id"]: r for r in t if r["PostTypeId"] == 1}
        n_ans = 0
        for r in t:
            if r["PostTypeId"] != 2:
                continue
            n_ans += 1
            q = qs.get(r["ParentId"])
            if not q or not r["Body"] or not q["Body"] or not q["Title"]:
                continue
            if not (before(r["CreationDate"]) and before(r["LastEditDate"]) and before(q["CreationDate"])
                    and before(q["LastEditDate"])):
                continue
            if (r["Score"] or 0) < 1:
                continue
            body = r["Body"].strip()
            # conversion leftovers in this dump (runs of empty lines, zero-width characters): skip those answers
            if "\n\n\n\n" in body or "\u200b" in body or "\u200b" in q["Body"]:
                continue
            m = c.measures(body)
            if not 120 <= m["prose_words"] <= 560:
                continue
            rows.append({
                "id": f"so-{r['Id']}", "kind": "answer", "source": "mikex86/stackoverflow-posts",
                "date": str(r["CreationDate"])[:10], "last_edit": str(r["LastEditDate"] or "")[:10],
                "title": q["Title"], "site_or_author": f"stackoverflow.com:user{r['OwnerUserId']}" if r["OwnerUserId"] else "",
                "url": f"https://stackoverflow.com/a/{r['Id']}", "site": "stackoverflow",
                "tags": list(q["Tags"] or []), "score": r["Score"], "accepted": q["AcceptedAnswerId"] == r["Id"],
                "question_id": q["Id"], "question": q["Body"].strip(), "text": body, **m,
            })
        print(f"so {os.path.basename(path)}: {len(qs)} questions, {n_ans} answers, {len(rows)} candidates so far",
              file=sys.stderr)
    c.write_jsonl(out, rows)


if __name__ == "__main__":
    main(*sys.argv[1:])
