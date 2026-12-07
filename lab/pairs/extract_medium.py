"""Medium articles (fabiochiu/medium-articles) -> article candidates.

Usage: python -I extract_medium.py <medium_articles.csv> <out.jsonl>
"""
import ast, csv, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as c

csv.field_size_limit(1 << 30)
BAD_TAGS = re.compile(r"crypto|bitcoin|blockchain|nft|ethereum|defi|forex|trading|seo|affiliate|make money|marketing|"
                      r"advertis|sales|ico\b|token|binance|casino|betting|press release|sponsored|startup|dropshipping|"
                      r"poetry|poem|fiction|short story|news\b", re.I)
SOFTWARE_TAGS = re.compile(r"programming|software|javascript|python|coding|web development|data science|machine learning|"
                           r"deep learning|artificial intelligence|\bai\b|technology|tech\b|react|java\b|devops|android|ios|"
                           r"swift|kotlin|aws|cloud|docker|kubernetes|golang|rust|node|sql|database|data|ux|ui\b|design|"
                           r"engineering|developer|algorithms|nlp|computer|tableau|analytics|cybersecurity|blockchain|app\b",
                           re.I)
CREDIT = re.compile(r"^(?:(?:Photo|Image|Picture|Illustration|Cover photo|Header image|Source)s?(?: credit)?:? (?:by|from|via|courtesy)?.{0,80}"
                    r"(?:Unsplash|Pexels|Pixabay|Shutterstock|Getty|Wikimedia|Flickr|Canva|Freepik|author|iStock).{0,40}"
                    r"|Photo by [^.]{0,60}"
                    r"|(?:Photo(?:graph)?s?|Photography|Images?|Illustrations?|Pictures?|Credits?)(?: credits?)?\s*[:\u2014\u2013-].{0,80}"
                    r"|.{0,60}\b(?:via|on|from) (?:Unsplash|Pexels|Pixabay|Shutterstock|Getty Images|Wikimedia Commons|Flickr)\.?)$", re.I)
CAPTION_SOURCE = re.compile(r"(?:Source|Credit|Image|Photo|Photograph|Via)s?:\s*[^.]{1,60}\.?\)?$", re.I)
NEWSY = re.compile(r"news|times|daily|gazette|herald|tribune|press|report|market|journal|wire|today|magazine|research", re.I)
MARKET = re.compile(r"market size|CAGR|market report|market research|Research, Inc|press release|forecast period|"
                    r"key players|according to a new report", re.I)
# newspaper turns code blocks into one paragraph per line; such articles cannot keep their code as code
CODE_PARA = re.compile(r"[;{}]$|^[{}]|^(?:import|from \S+ import|def|class|public|private|const|let|var|function|return|"
                       r"#include|\$ |npm |pip |git |sudo |SELECT|<\w+)\b|=>|\(\)\s*[:{;]?$|^\s*\w+\.\w+\(.*\)\s*;?$")
PROMO = re.compile(r"click here|sign up|subscribe|promo code|discount|buy now|use code|limited offer|join my|"
                   r"affiliate link|my course|free trial|download (?:my|the|our) free|newsletter", re.I)


def main(src, out):
    rows, n = [], 0
    with open(src, newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            n += 1
            ts = (r.get("timestamp") or "")[:10]
            if not ts or ts >= c.CUTOFF:
                continue
            text = (r.get("text") or "").strip()
            title = (r.get("title") or "").strip()
            try:
                tags = ast.literal_eval(r.get("tags") or "[]")
                authors = ast.literal_eval(r.get("authors") or "[]")
            except Exception:
                continue
            if any(BAD_TAGS.search(t) for t in tags):
                continue
            url = r.get("url") or ""
            pm = re.match(r"https?://(?:www\.)?medium\.com/([^/]+)/", url)
            if pm and NEWSY.search(pm.group(1)) or any(NEWSY.search(a) for a in authors):
                continue
            if MARKET.search(title + "\n" + text) or "\u200d" in text or "\u200b" in text:
                continue
            # newspaper puts the title as the first line when it repeats it; the anchor body starts after it
            lines = text.split("\n")
            if lines and lines[0].strip() == title:
                lines = lines[1:]
            # image credits are captions under pictures, not paragraphs the author wrote; drop those lines only
            lines = [l for l in lines if not CREDIT.match(l.strip())
                     and not (len(l.split()) <= 45 and CAPTION_SOURCE.search(l.strip()))]
            text = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
            paras = [p for p in text.split("\n\n") if p.strip()]
            if len(paras) < 3:
                continue
            if sum(bool(CODE_PARA.search(p.strip())) for p in paras) >= 2:
                continue
            # roundups and quote collections: many paragraphs that are quotes of other writers
            if sum(p.lstrip()[:1] in "\"\u201c" for p in paras) > 0.25 * len(paras):
                continue
            w = len(c.words(text))
            if w < 230 or w > 760:
                continue
            if len(PROMO.findall(text)) >= 2:
                continue
            m = c.measures(text)
            rows.append({
                "id": c.short_id("medium", r.get("url") or title + ts),
                "kind": "article", "source": "fabiochiu/medium-articles", "date": ts, "title": title,
                "site_or_author": ("medium:" + authors[0]) if authors else "", "url": r.get("url", ""),
                "tags": tags, "software": any(SOFTWARE_TAGS.search(t) for t in tags), "text": text, **m,
            })
    c.write_jsonl(out, rows)
    print(f"medium: {n} rows read, {len(rows)} candidates", file=sys.stderr)


if __name__ == "__main__":
    main(*sys.argv[1:3])
