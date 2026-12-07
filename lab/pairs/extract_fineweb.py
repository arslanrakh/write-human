"""Personal blog posts from a FineWeb CC-MAIN-2021-43 shard -> article candidates.

FineWeb text comes from trafilatura: one line per block element (paragraph, list item, quote, heading), no markup.
Each line becomes a Markdown paragraph (blank line between lines). Only blog hosts are read, only post URLs
(/YYYY/MM/slug, /p/slug, /post/...), and only texts whose lines are mostly full paragraphs, so flattened lists and
link lists stay out. When the first line repeats the URL slug it is the post title: it goes to `title` and leaves
the body; a leading date line goes too.

Usage: uv run --with pyarrow python -I extract_fineweb.py <out.jsonl> <shard.parquet> [...]
"""
import os, re, statistics, sys

import pyarrow.parquet as pq

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as c

HOSTS = re.compile(r"^https?://([a-z0-9-]+\.(?:blogspot\.com|wordpress\.com|livejournal\.com|typepad\.com|substack\.com|"
                   r"github\.io|weebly\.com|wixsite\.com|ghost\.io))(/.*)$", re.I)
POST_PATH = re.compile(r"^/(?:\d{4}/\d{2}/(?:\d{2}/)?[^/?#]{8,}|p/[^/?#]{8,}|post/[^?#]{8,}|\d{4,}\.html)/?(?:[?#].*)?$")
DATE_LINE = re.compile(r"^(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,? )?(?:[A-Z][a-z]+ \d{1,2},? \d{4}|\d{1,2} [A-Z][a-z]+,? \d{4})$")
BOILER = re.compile(r"^(?:Posted by|Share this|Like this|Related|Labels?:|Tags?:|Filed under|Leave a comment|"
                    r"\d+ comments?|Comments?$|Reply$|Subscribe|Follow)", re.I)
SOFTWARE = re.compile(r"\b(?:code|coding|programming|software|developer|javascript|python|linux|github|api|server|"
                      r"database|compiler|kubernetes|docker|algorithm|app|framework|function|repository|deploy)\b", re.I)
BAD = re.compile(r"\b(?:casino|bitcoin|crypto|forex|loan|viagra|cbd|essay writing|seo|affiliate|coupon|promo code)\b", re.I)


def slug_words(path):
    s = re.sub(r"\.html?$|[?#].*$", "", path.rstrip("/")).split("/")[-1]
    return [w for w in re.split(r"[-_+]", s.lower()) if w and not w.isdigit()]


def main(out, *shards):
    rows = []
    for path in shards:
        t = pq.read_table(path, columns=["text", "id", "url", "date", "dump", "language_score"]).to_pylist()
        for r in t:
            m = HOSTS.match(r["url"])
            if not m or not POST_PATH.match(m.group(2)):
                continue
            host = m.group(1).lower()
            lines = [l.strip() for l in r["text"].split("\n") if l.strip()]
            title = ""
            if lines and DATE_LINE.match(lines[0]):
                lines = lines[1:]
            sw = slug_words(m.group(2))
            if lines and sw and len(lines[0].split()) <= 20:
                tw = {w.lower() for w in c.words(lines[0])}
                if sum(w in tw for w in sw) >= 0.6 * len(sw):
                    title, lines = lines[0], lines[1:]
            if lines and DATE_LINE.match(lines[0]):
                lines = lines[1:]
            if len(lines) < 3 or any(BOILER.match(l) for l in lines):
                continue
            # a line that stops mid-sentence and goes on in lower case is a hard line break, not a paragraph
            if any(not re.search(r"[.!?:;\"\u201d')\]]$", a) and re.match(r"^[a-z]", b) for a, b in zip(lines, lines[1:])):
                continue
            lens = [len(c.words(l)) for l in lines]
            total = sum(lens)
            if not 250 <= total <= 700:
                continue
            if statistics.median(lens) < 25 or sum(n for n in lens if n < 8) > 0.1 * total:
                continue
            text = "\n\n".join(lines)
            if BAD.search(text) or not c.is_english(text):
                continue
            rows.append({
                "id": c.short_id("fw", r["id"]), "kind": "article", "source": "HuggingFaceFW/fineweb CC-MAIN-2021-43",
                "date": r["date"][:10], "date_kind": "crawl", "title": title, "site_or_author": host, "url": r["url"],
                "tags": [], "software": len(SOFTWARE.findall(text)) >= 3, "text": text, **c.measures(text),
            })
        print(f"fineweb {os.path.basename(path)}: {len(t)} docs, {len(rows)} candidates so far", file=sys.stderr)
    c.write_jsonl(out, rows)


if __name__ == "__main__":
    main(*sys.argv[1:])
