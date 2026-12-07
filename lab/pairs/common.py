"""Shared text measures for the anchor corpus: words, prose words, paragraphs, English check, shingles.

Prose words are the words outside fenced and indented code blocks, tables, link lists, HTML blocks, URLs and
image tags. Inline code counts as prose (it sits inside a sentence).
"""
import hashlib, json, re

CUTOFF = "2022-11-30"

WORD = re.compile(r"[^\W_](?:[\w'’.-]*[^\W_])?")
FENCE = re.compile(r"^\s{0,3}(```+|~~~+)")
URL = re.compile(r"https?://\S+|www\.\S+")
MD_LINK = re.compile(r"!?\[([^\]]*)\]\([^)]*\)")
MD_REF = re.compile(r"^\s{0,3}\[[^\]]+\]:\s*\S+.*$")
HTML_TAG = re.compile(r"</?[A-Za-z][\w-]*(?:\s[^<>]*)?/?>|<!--.*?-->", re.S)
LIST_ITEM = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+(.*)$")
LONG_INLINE_CODE = re.compile(r"`[^`\n]{41,}`")  # formulas and commands pasted inline are code, not prose
TABLE_SEP = re.compile(r"^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$")


def words(text):
    return WORD.findall(text)


def blocks(text):
    """Split Markdown into blocks: (type, text). Types: code, table, html, heading, list, para."""
    lines = text.replace("\r\n", "\n").split("\n")
    out, buf, i = [], [], 0

    def flush():
        if buf:
            b = "\n".join(buf)
            out.append((classify(b), b))
            buf.clear()

    while i < len(lines):
        ln = lines[i]
        m = FENCE.match(ln)
        if m:
            flush()
            mark = m.group(1)[0] * 3
            j = i + 1
            while j < len(lines) and not lines[j].lstrip().startswith(mark):
                j += 1
            out.append(("code", "\n".join(lines[i:j + 1])))
            i = j + 1
            continue
        if not ln.strip():
            flush()
        else:
            buf.append(ln)
        i += 1
    flush()
    return out


def classify(b):
    ls = [l for l in b.split("\n") if l.strip()]
    if all(l.startswith("    ") or l.startswith("\t") for l in ls):
        return "code"
    if len(ls) >= 2 and any(TABLE_SEP.match(l) for l in ls[:3]) and sum("|" in l for l in ls) >= len(ls) - 1:
        return "table"
    if ls[0].lstrip().startswith("<") and HTML_TAG.sub("", b).strip() == "":
        return "html"
    if len(ls) == 1 and re.match(r"^\s{0,3}#{1,6}\s", ls[0]):
        return "heading"
    if LIST_ITEM.match(ls[0]):
        return "list"
    return "para"


def is_link_item(content):
    """A list item that is mostly a link (link lists, tables of contents, badges)."""
    no_links = MD_LINK.sub("", content)
    no_links = URL.sub("", no_links)
    rest = words(no_links)
    linked = sum(len(words(m.group(1))) for m in MD_LINK.finditer(content)) + len(URL.findall(content))
    return linked > 0 and len(rest) <= max(3, linked)


def prose_text(text):
    """The part of a Markdown text that counts as prose."""
    keep = []
    for t, b in blocks(text):
        if t in ("code", "table", "html"):
            continue
        lines = []
        for l in b.split("\n"):
            if MD_REF.match(l):
                continue
            m = LIST_ITEM.match(l)
            if m and is_link_item(m.group(1)):
                continue
            lines.append(l)
        s = "\n".join(lines)
        s = MD_LINK.sub(lambda m: "" if m.group(0).startswith("!") else m.group(1), s)
        s = URL.sub(" ", s)
        s = HTML_TAG.sub(" ", s)
        s = LONG_INLINE_CODE.sub(" ", s)
        keep.append(s)
    return "\n\n".join(keep)


def measures(text):
    w = len(words(HTML_TAG.sub(" ", URL.sub(" ", MD_LINK.sub(lambda m: m.group(1), text)))))
    pw = len(words(prose_text(text)))
    bl = blocks(text)
    paras = sum(1 for t, b in bl if t == "para")
    return {"words": w, "prose_words": pw, "paragraphs": paras, "blocks": len(bl),
            "prose_share": round(pw / w, 3) if w else 0.0}


STOP = set("""the of and to a in that is was he for it with as his on be at by i this had not are but from or have an
they which one you were her all she there would their we him been has when who will more no if out so said what up its
about into than them can only other new some could time these two may then do first any my now such like our over man
me even most made after also did many before must through back years where much your way well down should because each
just those people how too little state good very make world still own see men work long get here between both life
being under never day same another know while last might us great old year off come since against go came right used
take three""".split())


def english_score(text):
    toks = [t.lower() for t in words(prose_text(text)) if t.isalpha()]
    if len(toks) < 30:
        return 0.0
    return sum(t in STOP for t in toks) / len(toks)


def non_latin_share(text):
    letters = [c for c in text if c.isalpha()]
    if not letters:
        return 1.0
    return sum(1 for c in letters if ord(c) > 0x24F) / len(letters)


def is_english(text):
    return english_score(text) >= 0.30 and non_latin_share(text) < 0.02


def shingles(text, n=5):
    toks = [t.lower() for t in words(prose_text(text))]
    return {hashlib.blake2b(" ".join(toks[i:i + n]).encode(), digest_size=8).digest() for i in range(max(0, len(toks) - n + 1))}


def h(s, salt=""):
    return int(hashlib.sha256((salt + s).encode()).hexdigest(), 16)


def short_id(prefix, key):
    return f"{prefix}-{hashlib.sha256(key.encode()).hexdigest()[:12]}"


def write_jsonl(path, rows):
    with open(path, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")


def read_jsonl(path):
    with open(path, encoding="utf-8") as f:
        return [json.loads(l) for l in f if l.strip()]
