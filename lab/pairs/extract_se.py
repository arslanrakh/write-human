"""Answers from non-programming Stack Exchange sites (data dump of 2022-10-05) -> answer candidates.

The dump stores bodies as HTML. They are converted to Markdown with markdownify: ATX headings, fenced code blocks,
"> " quotes, "-" bullets, "*" emphasis, and no escaping added, so punctuation stays as the author typed it.

Usage: uv run --with markdownify python -I extract_se.py <out.jsonl> <site>:<Posts.xml> [...]
"""
import os, re, sys
import xml.etree.ElementTree as ET

from markdownify import markdownify

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as c


def md(html):
    s = markdownify(html, heading_style="ATX", bullets="-", strong_em_symbol="*", code_language="",
                    escape_asterisks=False, escape_underscores=False, escape_misc=False)
    s = re.sub(r"[ \t]+\n", lambda m: "  \n" if m.group(0).startswith("  ") else "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def before(d):
    return not d or d[:10] < c.CUTOFF


def main(out, *specs):
    rows = []
    for spec in specs:
        site, path = spec.split(":", 1)
        qs, ans = {}, []
        for _, el in ET.iterparse(path):
            if el.tag != "row":
                continue
            a = el.attrib
            if a.get("PostTypeId") == "1":
                qs[a["Id"]] = {k: a.get(k) for k in ("Id", "Title", "Body", "Tags", "CreationDate", "LastEditDate",
                                                     "AcceptedAnswerId", "ClosedDate")}
            elif a.get("PostTypeId") == "2" and int(a.get("Score", "0")) >= 2 and a.get("OwnerUserId"):
                ans.append({k: a.get(k) for k in ("Id", "ParentId", "Body", "Score", "CreationDate", "LastEditDate",
                                                  "OwnerUserId")})
            el.clear()
        n0 = len(rows)
        for r in ans:
            q = qs.get(r["ParentId"])
            if not q or not q["Title"] or q.get("ClosedDate"):
                continue
            if not (before(r["CreationDate"]) and before(r["LastEditDate"])):
                continue
            # cheap length check on the HTML before converting
            if not 100 <= len(r["Body"].split()) <= 900:
                continue
            body = md(r["Body"])
            m = c.measures(body)
            if not 120 <= m["prose_words"] <= 560:
                continue
            tags = re.findall(r"<([^>]+)>", q["Tags"] or "") or [t for t in (q["Tags"] or "").split("|") if t]
            rows.append({
                "id": f"se-{site}-{r['Id']}", "kind": "answer", "source": "Stack Exchange data dump 2022-10-05 (archive.org stackexchange_20221005)",
                "date": r["CreationDate"][:10], "last_edit": (r["LastEditDate"] or "")[:10], "title": q["Title"],
                "site_or_author": f"{site}.stackexchange.com:user{r['OwnerUserId']}",
                "url": f"https://{site}.stackexchange.com/a/{r['Id']}", "site": site, "tags": tags,
                "score": int(r["Score"]), "accepted": q["AcceptedAnswerId"] == r["Id"], "question_id": q["Id"],
                "question": md(q["Body"]), "text": body, **m,
            })
        print(f"se {site}: {len(qs)} questions, {len(ans)} scored answers, {len(rows) - n0} candidates", file=sys.stderr)
    c.write_jsonl(out, rows)


if __name__ == "__main__":
    main(*sys.argv[1:])
