"""Paragraphs, sentences and the rules that need them (cli/src/structure.ts must match).

blocks():     the text as a list of blocks: paragraphs, headings, list items, quotes, tables and code. A blank line
              ends a block; a Markdown heading, a list marker, a table row, a quote or a code fence starts one. A
              paragraph of one short line with no closing punctuation, or a line that is all bold, is a heading
              too (plain-text articles write headings that way), unless it is the last block.
Code is a fenced block, or lines indented by four spaces or a tab after a blank line (unless they continue a list
              item).
sentences():  the sentences of a paragraph, list item or quote. A sentence ends at . ! ? (and closing quotes or
              brackets) before a space, unless an abbreviation precedes it, the next word starts in lower case or
              it is inside inline code (`cd .. && make`).
closing_no_new(): the closing move of current models: in a text of three or more paragraphs, the last paragraph
              brings no number, name or code that the text has not used before.
wh_heading(): a heading inside the text that opens with What, Why or How and goes on as a clause.
hung_spans(): a phrase without a verb of its own set off by a comma or a dash after a noun or a clause it
              specifies, at the end of a sentence or in its middle, with its kind: an apposition ("Joss Whitcombe,
              the editor, said yes"), a measure or a state ("..., 3 days past its date"), a participle in -ing or a
              past participle ("..., growing by 60 GB a month", "..., built from billions of words, mark ..."). Closed
              classes only (articles, possessives, auxiliaries, pronouns, prepositions, conjunctions, subordinators,
              the irregular verb forms); where they cannot tell, it is silent.

Offsets are UTF-16 code units on the TypeScript side and code points here; they agree for text in the Basic
Multilingual Plane, which is what the agreement test (test_structure.py) feeds both sides.
"""
import re
import unicodedata

from textspec import INLINE_CODE_RE, WORD_RE, mask

FENCE_RE = re.compile(r"[ \t]{0,3}(?:```|~~~)")
HEADING_RE = re.compile(r"[ \t]{0,3}#{1,6}[ \t]+\S")
ITEM_RE = re.compile(r"[ \t]*(?:[-*+\u2022]|[0-9]+[.)])[ \t]+")
TABLE_RE = re.compile(r"[ \t]*\|")
QUOTE_RE = re.compile(r"[ \t]*>")
BOLD_LINE_RE = re.compile(r"[ \t]*\*\*[^*\n]+\*\*:?[ \t]*$")
SENT_END_RE = re.compile("[.!?]+[\"')\\]\u201d\u2019]*(?=[ \t\r\n]|$)")
# The text before a full stop that does not end a sentence: an abbreviation or a single capital (an initial).
ABBREV_RE = re.compile(r"(?:^|[ \t\r\n(])(?:e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|St|Jr|Sr|cf|Fig|approx|No|al|U\.S|a\.k\.a|[A-Z])\.$")
NUMBER_RE = re.compile(r"[0-9]+(?:[.,][0-9]+)*")
PSEUDO_HEADING_END = set(".!?:;,\u2026\"')")
NOT_NAMES = {"I'm", "I've", "I'd", "I'll"}


def _upper_initial(s: str) -> bool:
    return bool(s) and unicodedata.category(s[0]) == "Lu"


def _lower(c: str) -> bool:
    return unicodedata.category(c) == "Ll"


# Only these count as white space, on both sides: Python and JavaScript disagree about a few rare characters.
WS = " \t\r\n"


def blocks(text: str) -> list:
    """List of dicts: kind (para, heading, item, quote, table, code), start, end (end excludes the newline),
    body (offset where the content starts, after a list or quote marker)."""
    out = []
    cur = None
    fence = False
    pos = 0
    for line in text.split("\n"):
        end = pos + len(line)
        stripped = line.strip(" \t\r")
        indented = line.startswith("    ") or line.startswith("\t")
        if fence:
            cur["end"] = end
            if FENCE_RE.match(line):
                fence = False
                out.append(cur)
                cur = None
        elif FENCE_RE.match(line):
            if cur:
                out.append(cur)
            cur = {"kind": "code", "start": pos, "end": end, "body": pos}
            fence = True
        elif not stripped:
            if cur:
                out.append(cur)
            cur = None
        elif cur and cur["kind"] == "code" and indented:
            cur["end"] = end
        elif cur is None and indented and not (out and out[-1]["kind"] == "item"):
            cur = {"kind": "code", "start": pos, "end": end, "body": pos}
        elif HEADING_RE.match(line):
            if cur:
                out.append(cur)
            cur = None
            out.append({"kind": "heading", "start": pos, "end": end, "body": pos})
        elif ITEM_RE.match(line):
            if cur:
                out.append(cur)
            cur = {"kind": "item", "start": pos, "end": end, "body": pos + ITEM_RE.match(line).end()}
        elif TABLE_RE.match(line):
            if cur and cur["kind"] == "table":
                cur["end"] = end
            else:
                if cur:
                    out.append(cur)
                cur = {"kind": "table", "start": pos, "end": end, "body": pos}
        elif QUOTE_RE.match(line):
            if cur and cur["kind"] == "quote":
                cur["end"] = end
            else:
                if cur:
                    out.append(cur)
                cur = {"kind": "quote", "start": pos, "end": end, "body": pos + line.index(">") + 1}
        elif cur and cur["kind"] in ("para", "item", "quote"):
            cur["end"] = end
        else:
            if cur:
                out.append(cur)
            cur = {"kind": "para", "start": pos, "end": end, "body": pos + len(line) - len(line.lstrip(" \t"))}
        pos = end + 1
    if cur:
        out.append(cur)
    # One short line without closing punctuation, or an all-bold line, heads what follows it.
    for i, b in enumerate(out[:-1]):
        if b["kind"] != "para":
            continue
        seg = text[b["body"]:b["end"]].rstrip(WS)
        if "\n" in seg:
            continue
        if BOLD_LINE_RE.match(seg):
            b["kind"] = "heading"
            continue
        words = WORD_RE.findall(seg.replace("*", " "))
        first = seg.lstrip("*_ \t")
        if 1 <= len(words) <= 10 and seg[-1:] not in PSEUDO_HEADING_END and first and (
                _upper_initial(first) or unicodedata.category(first[0]) == "Nd"):
            b["kind"] = "heading"
    return out


def sentences(text: str, block: dict) -> list:
    """(start, end) of the sentences of a paragraph, list item or quote; [] for other blocks."""
    if block["kind"] not in ("para", "item", "quote"):
        return []
    a0, b0 = block["body"], block["end"]
    seg = text[a0:b0]
    code = [(m.start(), m.end()) for m in INLINE_CODE_RE.finditer(seg)]
    spans = []
    s0 = 0
    for m in SENT_END_RE.finditer(seg):
        if any(a <= m.start() < b for a, b in code):
            continue  # a full stop inside inline code ends no sentence
        e = m.end()
        if m.group(0) == "." and ABBREV_RE.search(seg[max(s0, m.start() - 11):m.start() + 1]):
            continue
        rest = seg[e:].lstrip(WS)
        if rest and (_lower(rest[0]) or rest[0] in ",;:"):
            continue
        spans.append((s0, e))
        s0 = e
    if seg[s0:].strip(WS):
        spans.append((s0, len(seg)))
    out = []
    for a, b in spans:
        part = seg[a:b]
        a += len(part) - len(part.lstrip(WS))
        b = a + len(seg[a:b].rstrip(WS))
        if b > a and WORD_RE.search(seg[a:b]):
            out.append((a0 + a, a0 + b))
    return out


def locate(text: str, bl: list, offset: int) -> tuple:
    """(paragraph index, sentence index) of an offset: the block that holds it (or the last one before it) and
    the sentence of that block that holds it (or the last one that starts before it), 0 when there is none."""
    p = 0
    for i, b in enumerate(bl):
        if b["start"] <= offset:
            p = i
        else:
            break
    if not bl:
        return 0, 0
    s = 0
    for j, (a, _) in enumerate(sentences(text, bl[p])):
        if a <= offset:
            s = j
    return p, s


def _names(text: str, span: tuple) -> list:
    """Capitalised words of a sentence other than its first word (names, products, acronyms)."""
    ws = WORD_RE.findall(text[span[0]:span[1]])
    return [w for w in ws[1:] if len(w) > 1 and _upper_initial(w) and w not in NOT_NAMES]


def closing_no_new(text: str) -> list:
    """[(start, end)] of the last paragraph when it adds no number, name or code; [] otherwise."""
    bl = blocks(text)
    paras = [b for b in bl if b["kind"] == "para" and sentences(text, b)]
    if len(paras) < 3:
        return []
    last = paras[-1]
    if "`" in text[last["start"]:last["end"]] or "|" in mask(text)[last["start"]:last["end"]]:
        return []
    before = text[:last["start"]]
    words_before = set(WORD_RE.findall(before))
    numbers_before = set(NUMBER_RE.findall(before))
    ss = sentences(text, last)
    for sp in ss:
        if any(n not in words_before for n in _names(text, sp)):
            return []
    if any(n not in numbers_before for n in NUMBER_RE.findall(text[last["start"]:last["end"]])):
        return []
    return [(ss[0][0], ss[-1][1])]


WH_WORDS = {"what", "why", "how", "where", "when", "who", "which"}
HEADING_LEAD_RE = re.compile(r"^[ \t#*_]*(?:[0-9]+[.)][ \t]*)?")
HEADING_TRAIL_RE = re.compile(r"[ \t#*_:]+$")


def wh_heading(text: str) -> list:
    """Headings (not the first block, which is the title, and not the last) that open with a question word and go on
    as a clause: "What I learned", "Why it matters". A question that ends with "?" (a FAQ entry) and a task title
    "How to ..." are left alone: people title documentation that way."""
    bl = blocks(text)
    out = []
    for i, b in enumerate(bl):
        if i == 0 or i == len(bl) - 1 or b["kind"] != "heading":
            continue
        core = HEADING_TRAIL_RE.sub("", HEADING_LEAD_RE.sub("", text[b["start"]:b["end"]]))
        ws = [w.lower() for w in WORD_RE.findall(core)]
        if len(ws) >= 2 and ws[0] in WH_WORDS and not core.endswith("?") and ws[:2] != ["how", "to"]:
            out.append((b["start"], b["end"]))
    return out


def _closed(s: str) -> set:
    return set(s.split(" "))


# Closed classes for the rules on a phrase without a verb set off after a noun or a clause. No nouns or adjectives
# stand here, and the only verbs are the auxiliaries and the irregular forms.
HUNG_DET = _closed("a an the its his her their our my your")
HUNG_ARTICLE = _closed("a an the")
HUNG_DEM = _closed("this that these those")
# Words that take a single noun: after one of them and one word, a word in -s is a verb ("each class stands for").
HUNG_SINGULAR = _closed("a an each every one another")
HUNG_AUX = _closed(
    "is are was were be been being am has have had do does did will would can could shall should may might must "
    "isn't aren't wasn't weren't don't doesn't didn't won't can't couldn't wouldn't shouldn't hasn't haven't hadn't "
    "it's that's there's here's he's she's i'm we're they're you're i've we've they've you've i'd we'd they'd you'd "
    "he'd she'd i'll we'll they'll you'll it'll")
HUNG_SUBJ = _closed("i you he she it we they there")
HUNG_NONFINITE = _closed("be being been")
# Adverbs that link a sentence to the one before; one of them before a comma is no noun ("Therefore, ...").
HUNG_ADVERB = _closed(
    "therefore nevertheless nonetheless however meanwhile moreover furthermore instead thus hence indeed besides "
    "otherwise also still yet again then now today here there later earlier first second third finally likewise anyway")
# A pronoun after a word that is no preposition makes a clause ("the way it works", "the sun hit them").
HUNG_PRON = _closed("i you he she it we they me him us them")
HUNG_OBJ = _closed("me him us them")
# Words that stand before a verb, not inside a description.
HUNG_CLAUSE = _closed("there not never always often already still also just usually sometimes rarely")
HUNG_SUB = _closed("who whom whose which that what how why while when where because as after before since until if "
                   "unless though although whereas once")
HUNG_CONJ = _closed("and or but nor plus then so yet")
HUNG_WH_REL = _closed("which whom whose")
HUNG_PREP = _closed(
    "of in on at to for with by from into onto over under about above below across after against along among around "
    "before behind beneath beside besides between beyond despite down during except inside like near off out outside "
    "past per since than through throughout till toward towards until up upon via within without")
# Words that open a fronted part: subordinators, prepositions, conjunctions, "every"/"each" ("Every time ...") and
# the words in -ever ("Whatever the reason, ...").
HUNG_FRONT = HUNG_SUB | HUNG_PREP | HUNG_CONJ | _closed("every each whenever wherever however whatever whoever whichever")
# Words in -ing that are a preposition or a pronoun, not a participle.
HUNG_NOT_ING = _closed("during nothing something anything everything")
# Participles that have become prepositions: left alone, but counted when asked (hung_spans with prep_like).
HUNG_PREPLIKE = _closed("including excluding regarding concerning considering following according depending pending "
                        "barring assuming given provided")
# The irregular verb forms of English, a closed set like the auxiliaries: past forms that are never participles
# (a finite verb), participles that are never past forms, and forms that are both.
HUNG_PAST_ONLY = _closed(
    "arose awoke became began bit blew broke chose came drank drove ate fell flew forbade forgave forgot froze gave "
    "went grew hid knew lay rode rang rose ran saw shook shrank sang sank spoke sprang stole stank strove swore swam "
    "took tore threw trod woke wore wove wrote withdrew undertook overcame overtook mistook")
HUNG_PART_ONLY = _closed(
    "arisen awoken borne born beaten begun bitten blown broken chosen done drawn drunk driven eaten fallen flown "
    "forbidden forgiven forgotten frozen given gone grown hidden known lain ridden risen seen shaken shown shrunk sung "
    "sunk spoken sprung stolen striven sworn swum taken torn thrown trodden woken worn woven written withdrawn "
    "undertaken overcome overtaken mistaken proven gotten")
HUNG_PAST_PART = _closed(
    "bent bound bled bred brought built burnt bought caught clung crept dealt dug fed felt fought found fled flung "
    "hung heard held kept knelt laid led leant learnt left lent lost made meant met paid said sought sold sent shot "
    "slept slid smelt sped spent spilt spun spat stood stuck stung strung swept swung taught told thought understood "
    "wept won wrung got sat")
# Forms that are present, past and participle at once: a verb inside a description, never a participle opener.
HUNG_SAME_FORM = _closed("bet burst cast cost cut hit hurt let put quit read rid set shed shut split spread thrust upset")
HUNG_COMPARE = _closed("more less fewer better worse")
# What opens a description besides an article or a possessive: a number, also as a word; a quantifier, "only" or
# "just" ("..., just a PIN of 4 digits", "..., only newer"); a word of degree before a number, an article or a
# quantifier ("about 40", "nearly a third", "exactly the", "almost all").
HUNG_NUMBER = _closed(
    "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen "
    "eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion dozen half")
HUNG_QUANT = _closed("every each some most mostly all both many few several only just")
# "A little", "a bit", "a lot": an amount said of the verb, not a description.
HUNG_AMOUNT = _closed("little bit lot")
HUNG_DEGREE = _closed("nearly almost roughly exactly barely precisely approximately")
HUNG_DEGREE_NUM = _closed("about around over under")  # prepositions: a word of degree only before a number
HUNG_MONTH = _closed("january february march april may june july august september october november december "
                     "jan feb mar apr jun jul aug sep sept oct nov dec")
# The typographic quotes, dashes and the ellipsis, by code: the repository holds no em dash character.
APOS, QUOTES = chr(0x2019), chr(0x201C) + chr(0x201D)
EN_DASH, EM_DASH, ELLIPSIS = chr(0x2013), chr(0x2014), chr(0x2026)
HUNG_TOKEN_RE = re.compile(rf"[^\W_]+(?:[-'{APOS}.][^\W_]+)*")
# A bold lead-in that ends a sentence ("**Check the law first.** In the UK ..."): the sentence starts after it.
HUNG_LEAD_RE = re.compile(r"[\s\S]*(?:[.:!?]\*\*|\*\*[.:!?])[ \t\r\n]+")
# A full stop ends the sentence; an exclamation is an aside of its own.
HUNG_END_RE = re.compile(rf"[.][\"')\]{QUOTES}{APOS}]*\Z")
# Where a description is hung on: a comma, a semicolon, a spaced hyphen or en dash, an em dash.
HUNG_SEP_RE = re.compile(rf"[,;][ \t\r\n]+|[ \t]+[-{EN_DASH}][ \t]+|[ \t]*{EM_DASH}[ \t]*")
# A colon that opens what follows it.
HUNG_COLON_RE = re.compile(r":[ \t\r\n]")
# A Markdown link counts by its text.
HUNG_LINK_RE = re.compile(r"\[([^\]\n]*)\]\([^)\n]*\)")
# A tail with code, a colon, brackets, quotes, emphasis or an ellipsis is not a plain description.
HUNG_TAIL_BAD_RE = re.compile(rf"[|:()\[\]\"*_>{QUOTES}{ELLIPSIS}]")
HUNG_QUOTED_RE = re.compile(rf"[()\[\]\"{QUOTES}]")
HUNG_ING_RE = re.compile(r"[a-z]{3,}ing\Z")
# An -ing word that opens a fronted part, the short ones too ("Using the proxy pattern, ...").
HUNG_ING_FRONT_RE = re.compile(r"[a-z]{2,}ing\Z")
HUNG_ED_RE = re.compile(r"[a-z]{2,}ed\Z")
HUNG_PART_ED_RE = re.compile(r"[a-z]{2,}[^e]ed\Z")
HUNG_VERB_RE = re.compile(r"[a-z]{3,}(?:s|ed)\Z")
HUNG_NOT_VERB_RE = re.compile(r"(?:ss|us|is)\Z")
HUNG_ER_RE = re.compile(r"[a-z]{2,}er\Z")
HUNG_YEAR_RE = re.compile(r"(?:1[0-9]|20)[0-9]{2}\Z")
DIGIT0 = re.compile(r"[0-9]")


def _hung_tokens(s: str) -> list:
    return [w.lower().replace(APOS, "'") for w in HUNG_TOKEN_RE.findall(s)]


def _is_ing(w: str) -> bool:
    return bool(HUNG_ING_RE.match(w)) and w not in HUNG_NOT_ING


def _is_num(w: str) -> bool:
    return bool(DIGIT0.match(w)) or (w != "" and all(p in HUNG_NUMBER for p in w.split("-")))


def _is_comparative(w: str) -> bool:
    return w in HUNG_COMPARE or bool(HUNG_ER_RE.match(w))


def _delink(s: str) -> str:
    return HUNG_LINK_RE.sub(r"\1", s)


def _at(xs: list, i: int) -> str:
    return xs[i] if 0 <= i < len(xs) else ""


def _is_past_part(w: str) -> bool:
    return w in HUNG_PART_ONLY or w in HUNG_PAST_PART or bool(HUNG_PART_ED_RE.match(w))


def _is_weak_verb(w: str) -> bool:
    """A word that may be a verb: in -s or -ed, or an irregular form that may be a past."""
    return ((bool(HUNG_VERB_RE.match(w)) and not HUNG_NOT_VERB_RE.search(w)) or w in HUNG_PAST_PART
            or w in HUNG_SAME_FORM)


HUNG_CLOSED = (HUNG_DET | HUNG_PRON | HUNG_SUB | HUNG_CONJ | HUNG_PREP | HUNG_QUANT | HUNG_DEGREE | HUNG_NUMBER
               | HUNG_AUX | HUNG_CLAUSE | HUNG_FRONT)


def _hung_verb_start(ws: list) -> bool:
    """True when the words open with a finite verb, after one adverb at most: an auxiliary or a past form ("said",
    "came"), or a word in -s or -ed that is not the first of a list ("apples and plums")."""
    i = 1 if _at(ws, 0) in HUNG_CLAUSE or _at(ws, 0).endswith("ly") else 0
    w = _at(ws, i)
    if w in HUNG_AUX or w in HUNG_PAST_ONLY:
        return True
    return _is_weak_verb(w) and len(ws) > i + 1 and ws[i + 1] not in HUNG_CONJ


def _hung_finite(ws: list) -> bool:
    """True when the words hold a finite verb: an auxiliary, a past form no article stands before, or a subject
    pronoun followed by a word of an open class."""
    return any((w in HUNG_AUX and w not in HUNG_NONFINITE)
               or (w in HUNG_PAST_ONLY and w not in HUNG_AMOUNT and _at(ws, i - 1) not in HUNG_DET)
               or (w in HUNG_SUBJ and i + 1 < len(ws) and ws[i + 1] not in HUNG_CLOSED)
               for i, w in enumerate(ws))


def _is_subj(w: str) -> bool:
    """A subject pronoun, also in a contraction ("I've", "they're")."""
    return w in HUNG_SUBJ or ("'" in w and w[:w.index("'")] in HUNG_SUBJ)


def _hung_verb_at(ws: list, i: int) -> bool:
    """A verb at position i that is no auxiliary: a word in -s or -ed or an irregular form after a word of an open
    class, before its object ("the paper kept those years", "every computer uses it"). Before a preposition it may
    be a plural or a participle ("good reasons to", "a blog built in Laravel")."""
    w, p, n = _at(ws, i), _at(ws, i - 1), _at(ws, i + 1)
    return (i >= 1 and _is_weak_verb(w) and p != "" and p not in HUNG_CLOSED and not _is_num(p) and not _is_ing(p)
            and (n in HUNG_DET or n in HUNG_DEM or n in HUNG_PRON or _is_num(n)))


def _hung_clause(ws: list) -> bool:
    """True when the words hold a clause: a finite verb, a verb before its object, or a word before an object
    pronoun ("that cost us")."""
    return _hung_finite(ws) or any(_hung_verb_at(ws, i) or (i >= 1 and w in HUNG_OBJ and ws[i - 1] not in HUNG_CLOSED)
                                   for i, w in enumerate(ws))


def _hung_joined_clause(ws: list) -> bool:
    """True when the words after a conjunction open a clause of their own: a subject pronoun, or a subject followed
    by its verb ("somebody's first job was", "every computer uses it"). A pronoun after the first word means a
    clause inside a noun phrase ("any other date you choose")."""
    if _is_subj(_at(ws, 0)) and len(ws) > 1:
        return True
    for i in range(min(len(ws), 8)):
        w = ws[i]
        if i > 0 and w in HUNG_PRON:
            return False
        if ((w in HUNG_AUX and w not in HUNG_NONFINITE)
                or (w in HUNG_PAST_ONLY and w not in HUNG_AMOUNT and _at(ws, i - 1) not in HUNG_DET)
                or _hung_verb_at(ws, i)):
            return True
    return False


def _hung_opener(tw: list):
    """The words that open a description, or None: start is the first word after them, det says the last of them is
    an article (no verb can follow it at once), num that they hold a number, ly that the first is an adverb in -ly
    ("mostly")."""
    i = 0
    while i < 2 and _at(tw, i) in HUNG_DEGREE:
        i += 1
    if _at(tw, i) in HUNG_DEGREE_NUM and _is_num(_at(tw, i + 1)):
        i += 1
    quant = det = num = False
    if _at(tw, i) in HUNG_QUANT:
        quant = True
        i += 1
        if _at(tw, i) == "of":
            i += 1
    if _at(tw, i) in HUNG_DET:
        det = True
        i += 1
    while _is_num(_at(tw, i)):
        num = True
        det = False
        i += 1
    if num and _at(tw, i) == "of":  # "two of whom ...", "three of them"
        i += 1
    if num and _at(tw, i) in ("a", "an"):  # a rate: "40 a month"
        det = True
        i += 1
    if not (quant or det or num):
        return None
    w0 = tw[0]
    return {"start": i, "det": det, "num": num,
            "ly": w0.endswith("ly") and (w0 in HUNG_DEGREE or w0 in HUNG_QUANT)}


def _hung_description(tw: list, op: dict) -> bool:
    """True when the tail, as far as closed classes tell, describes a thing and holds no verb of its own."""
    start = op["start"]
    # The description runs to the first subordinating word after its opening words; "all of which ..." is a clause.
    cut = next((i for i, w in enumerate(tw) if i > 0 and i >= start and w in HUNG_SUB), -1)
    if 0 <= cut <= start:
        return False
    # A comparison ("the same as you would"), and a manner or a time after the opening words: a preposition right
    # after them ("all in a very organized fashion", "mostly in the bran"), or a number that closes on "at a time"
    # or "in a row" ("one sip at a time", "three times in a row").
    if cut >= 0 and tw[cut] in ("as", "than"):
        return False
    # A relative clause after a preposition: "the ethics of which I now struggle with".
    if cut >= 0 and cut - start <= 3 and _at(tw, cut - 1) in HUNG_PREP and tw[cut] in HUNG_WH_REL:
        return False
    # "only" or "just" before a verb: "just check out the job boards".
    if start == 1 and tw[0] in ("only", "just"):
        nxt = _at(tw, 2)
        if nxt in HUNG_DET or nxt in HUNG_PRON or nxt in HUNG_PREP:
            return False
    if _at(tw, start) in HUNG_PREP:
        return False
    n = len(tw)
    if op["num"] and n >= 3 and tw[n - 3] in HUNG_PREP and tw[n - 2] in ("a", "an"):
        return False
    if cut < 0:
        cut = n
    np_ = tw[:cut]
    # The relative clause after the noun may run long ("a small open-source app that shows ..."); the noun may not.
    if len(np_) > 16:
        return False
    # An auxiliary, a past form that no article stands before ("the dog ran away", but "a saw"), a word that stands
    # before a verb, or a pronoun after a word that is no preposition ("the next day we left") makes a clause. An
    # object pronoun before a preposition that ends the phrase belongs to a clause inside it ("the parts people ask
    # us for").
    stranded = np_[-1] in HUNG_PREP
    if any(w in HUNG_AUX
           or (i >= start and (w in HUNG_CLAUSE or (w in HUNG_PAST_ONLY and w not in HUNG_AMOUNT
                                                    and _at(np_, i - 1) not in HUNG_DET)))
           or (i > 0 and w in HUNG_PRON and np_[i - 1] not in HUNG_PREP and not (stranded and w in HUNG_OBJ))
           for i, w in enumerate(np_)):
        return False
    # A conjunction joins items of a list ("a melon and 3 pears", "..., a sample when there is one and a few edge
    # cases"), unless an adverb in -ly opens the description ("mostly sports results and small ads").
    if not op["ly"] and any(w in HUNG_CONJ for w in np_):
        return False
    if not op["ly"] and any(w in HUNG_CONJ and (_at(tw, i + 1) in HUNG_DET or _is_num(_at(tw, i + 1)))
                            for i, w in enumerate(tw)):
        return False
    # Among the next words, a word in -s or -ed at the end or before a word that is no preposition, subordinator or
    # conjunction reads as a verb ("the job stops", "the towel catches the spray", "67 becomes 134", "all agreed");
    # right after an article or an adverb in -ly stands none ("a shared gondola", "mostly sports results").
    # After a word that takes a single noun and one word, a word in -s is a verb ("each class stands for one table").
    if (tw[0] in HUNG_SINGULAR and start == 1 and tw[1] not in HUNG_CLOSED and not HUNG_ING_FRONT_RE.match(tw[1])
            and _at(tw, 2).endswith("s") and _is_weak_verb(tw[2])):
        return False
    frm = start + 1 if op["det"] or op["ly"] else start
    for i in range(frm, min(len(np_), frm + 3)):
        w = np_[i]
        if not _is_weak_verb(w):
            continue
        # A preposition stands before no participle: "the ones without stayed at less than half" is a clause.
        if HUNG_ED_RE.match(w) and _at(np_, i - 1) in HUNG_PREP:
            return False
        nxt = tw[i + 1] if i + 1 < n else None
        if nxt is None or (nxt not in HUNG_PREP and nxt not in HUNG_SUB and nxt not in HUNG_CONJ):
            return False
    return True


def _hung_head(head: str, tw: list) -> bool:
    """True when the head before the separator is a complete sentence that the tail can hang on: no colon in it, no
    fronted part that the tail would be the clause of ("If the copy fails, the job stops"), no list that the tail
    would end ("We bought apples, pears, the big melons"), no date or comparison that the tail completes."""
    hw = _hung_tokens(head)
    # Four words at least, or three with an auxiliary ("I'm Ilse Brandt").
    if len(hw) < (3 if any(w in HUNG_AUX for w in hw) else 4) or ":" in head:
        return False
    last = hw[-1]
    # A head that ends on an article or a preposition lost its end to code or markup ("built around an ...").
    if last in HUNG_DET or last in HUNG_PREP:
        return False
    # A date: "January 28, 2017 caught ...". A comparison: "The higher the price, the greater the risk".
    if HUNG_YEAR_RE.match(tw[0]) and (DIGIT0.match(last) or last in HUNG_MONTH):
        return False
    if tw[0] == "the" and _is_comparative(_at(tw, 1)) and hw[0] == "the" and _is_comparative(hw[1]):
        return False
    # A fronted part ("If the copy fails, ...", "Every time ..., ...", "Years after the war, ...", "Using the proxy
    # pattern, ..."), also after an opening conjunction: silent, unless a clause with a subject pronoun stands
    # between it and the tail. "One of its disks ..." is a subject, not a fronted part.
    parts = HUNG_SEP_RE.split(head)
    lead_w = hw[1:] if hw[0] in HUNG_CONJ else hw
    w0, w1 = _at(lead_w, 0), _at(lead_w, 1)
    # A head of one part that opens with a preposition but holds a clause ("In March 2025 that cost us 140 kg") is
    # a sentence: the tail cannot be its clause.
    # After a word that is a preposition and a subordinator ("Since 2019 I've spent ..."), only a subject pronoun
    # after the second word shows the clause: "Since I came home" is the fronted part itself.
    if len(parts) == 1 and w0 in HUNG_PREP and w0 in HUNG_SUB:
        clause = any(i >= 2 and _is_subj(w) and hw[i - 1] not in HUNG_PREP and hw[i - 1] not in HUNG_SUB
                     for i, w in enumerate(hw))
    else:
        clause = (len(parts) == 1 and w0 in HUNG_PREP
                  and any((w in HUNG_AUX and w not in HUNG_NONFINITE) or w in HUNG_PAST_ONLY
                          or (i > 0 and w in HUNG_PRON and hw[i - 1] not in HUNG_PREP) for i, w in enumerate(hw)))
    fronted = not clause and (w0 in HUNG_FRONT or bool(HUNG_ING_FRONT_RE.match(w0)) or bool(HUNG_ED_RE.match(w0))
                              or (w0 not in HUNG_SUBJ and w0 not in HUNG_DET and w1 != "of" and w1 in HUNG_FRONT)
                              or (w0 == "the" and w1 in HUNG_COMPARE))
    prev = _hung_tokens(parts[-1])
    if prev and prev[0] in HUNG_CONJ:
        prev = prev[1:]
    p0 = _at(prev, 0)
    # The part before the tail is a clause with a subject pronoun ("..., we found a pallet of 96 jars of it"): what
    # stands before it is a fronted part or a clause of its own, not a list.
    own_clause = len(parts) > 1 and _is_subj(p0)
    if fronted and not own_clause:
        return False
    if len(parts) > 1 and not own_clause:
        # A list: the part before the tail is short or opens like a noun phrase, the sentence opens with one, or a
        # part after the first holds a conjunction inside it ("..., matching tables and a stereo, the cabinet").
        if len(prev) <= 3 or p0 in HUNG_DET or _is_num(p0) or hw[0] in HUNG_DET or _is_num(hw[0]):
            return False
        if any(i > 0 and w in HUNG_CONJ for p in parts[1:] for i, w in enumerate(_hung_tokens(p))):
            return False
        # The part before the tail is itself fronted: "..., and when I put it back, ...".
        if p0 in HUNG_SUB or p0 in HUNG_PREP:
            return False
    # A fronted part inside the clause: "I knew that after twenty minutes, my chest ...".
    return not any(i > 0 and (prev[i - 1] in HUNG_SUB or prev[i - 1] in HUNG_CONJ) and w in HUNG_FRONT
                   and w not in HUNG_CONJ for i, w in enumerate(prev))


def _hung_desc_kind(tw: list, raw: list):
    """The kind of description the words are, or None. raw holds the same words in their case."""
    # "a little", "a bit", "a lot": an amount said of the verb.
    if len(tw) == 2 and tw[0] in ("a", "an") and tw[1] in HUNG_AMOUNT:
        return None
    op = _hung_opener(tw)
    if not op or op["start"] >= len(tw):
        return None
    # A date or an address: "Monday, 5 May", "London, 221B Baker Street".
    if op["num"] and (tw[op["start"]] in HUNG_MONTH or _upper_initial(_at(raw, op["start"]))):
        return None
    if not _hung_description(tw, op):
        return None
    return "apposition" if not op["num"] and any(w in HUNG_DET for w in tw[:op["start"]]) else "measure"


def _hung_part_kind(tw: list):
    """The kind of participle phrase the words are, or None: an -ing form, or a past participle followed by a
    preposition or "as" ("built from billions of words", "pushed to the back"). A verb of its own before any
    subordinator or subject makes it a clause ("cooking is my passion", "cooling them would make the board work");
    so does a conjunction before a subject."""
    w = tw[0]
    if w in HUNG_PREPLIKE:
        return "prep"
    if _is_ing(w):
        # "morning and evening", "swimming or cycling": nouns in a list. "sparkling water", "masking tape": a noun.
        if _at(tw, 1) in HUNG_CONJ:
            return None
        if len(tw) == 2 and tw[1] not in HUNG_CLOSED and not tw[1].endswith("ly"):
            return None
        kind = "ing"
    elif _is_past_part(w):
        n1, n2 = _at(tw, 1), _at(tw, 2)
        if n1 not in HUNG_PREP and n1 != "as" and not (n1.endswith("ly") and n2 in HUNG_PREP):
            return None
        kind = "past"
    else:
        return None
    if len(tw) > 20:
        return None
    inner = False
    for i in range(1, len(tw)):
        x, p = tw[i], tw[i - 1]
        if p in HUNG_CONJ and x in HUNG_SUBJ:
            return None
        # Two -ing phrases joined by "or" are a choice between them ("which is better, saving time or saving space").
        if p == "or" and _is_ing(x):
            return None
        finite = (x in HUNG_AUX and x not in HUNG_NONFINITE) or x in HUNG_PAST_ONLY
        # A finite verb right after the verb of a clause inside the phrase belongs to a sentence whose subject the
        # phrase is: "seeing what works is part of the fun", "doing what you do is ...".
        if (inner and finite and i >= 2 and (tw[i - 2] in HUNG_SUB or tw[i - 2] in HUNG_SUBJ)
                and ((p.endswith("s") and _is_weak_verb(p)) or p in ("do", "does", "did"))):
            return None
        if x in HUNG_SUB or x in HUNG_SUBJ:
            inner = True
        # A clause after a noun without "that" holds a verb of its own: "billions of words people wrote before ...".
        # An auxiliary there is the verb of a sentence: "eating fresh fruit was ...".
        elif not inner and finite and not (x in HUNG_PAST_ONLY and i >= 3 and p not in HUNG_CLOSED
                                           and tw[i - 2] not in HUNG_CLOSED and not _is_num(p) and not _is_num(tw[i - 2])):
            return None
    return kind


def _hung_noun_side(ws: list) -> bool:
    """The noun a description in the middle of a sentence follows, before the verb: a short phrase with no clause in
    it and no fronted part ("Joss Whitcombe", "Small statistical models in the CLI"), not a linking adverb alone
    ("Therefore, ...")."""
    if not ws or len(ws) > 12:
        return False
    last = ws[-1]
    if last in HUNG_CLOSED and last not in HUNG_NUMBER:
        return False
    if len(ws) == 1 and (last in HUNG_ADVERB or last.endswith("ly")):
        return False
    w0 = ws[0]
    if w0 in HUNG_PREP or w0 in HUNG_CONJ or _is_ing(w0) or _is_past_part(w0) or HUNG_ED_RE.match(w0):
        return False
    return not any(w in HUNG_AUX or w in HUNG_PAST_ONLY or w in HUNG_PRON or w in HUNG_SUB or w in HUNG_CLAUSE
                   for w in ws)


def _sep_class(s: str) -> str:
    """The class of a separator: comma, semicolon or dash."""
    c = s.strip(WS)[:1]
    return c if c in (",", ";") else "-"


def _noun_list(h: str) -> bool:
    """A head that opens like a noun phrase and holds no finite verb starts a list, before a colon ("The calcium in
    your bones, the iron in your blood: all of it ...") or as the first of three parts."""
    hw = _hung_tokens(h)
    return (_at(hw, 0) in HUNG_DET or _is_num(_at(hw, 0))) and not _hung_finite(hw)


def hung_spans(text: str, prep_like: bool = False) -> list:
    """Every phrase without a verb of its own that is set off by a comma or a dash after a noun or a clause it
    specifies, in the middle of a sentence or at its end, with its kind (apposition, measure, ing, past; prep for
    participles that have become prepositions, only with prep_like): "Joss Whitcombe, the editor, said yes", "we
    found 96 jars of it, 3 days past its date", "Small statistical models in the CLI, built from billions of words,
    mark ...", "I've spent my Saturdays at the food bank, sorting donations and packing bags". At the end the same
    after a semicolon, and as a fragment after the full stop that opens with a number ("... 96 jars of it. 3 days
    past its date."). What follows a colon is left alone. Where the words cannot tell, the rule says nothing: a
    phrase that may hold a verb, a fronted part before it, a list, brackets, a title or a name (a capital), a phrase
    that opens with a preposition or a conjunction."""
    m = mask(text)
    out = []

    def push(a: int, b: int, k: str) -> None:
        if k != "prep" or prep_like:
            out.append((a, b, k))

    for b in blocks(text):
        prev_body = None
        for s, e in sentences(text, b):
            seg = m[s:e]
            lead = HUNG_LEAD_RE.match(seg)
            s0 = s + (lead.end() if lead else 0)
            seg = m[s0:e]
            end = HUNG_END_RE.search(seg)
            before = None if lead else prev_body
            prev_body = seg[:end.start()] if end else None
            if not end:
                continue
            body = seg[:end.start()]
            # What follows a colon is left alone.
            colon = HUNG_COLON_RE.search(body)
            if colon:
                body = body[:colon.start()]
            segs = []
            at, sep = 0, ""
            for c in [*HUNG_SEP_RE.finditer(body), None]:
                stop = c.start() if c else len(body)
                t = _delink(body[at:stop])
                raw = HUNG_TOKEN_RE.findall(t)
                fm = HUNG_TOKEN_RE.search(t)
                first = fm.group(0) if fm else ""
                segs.append({"start": at, "end": stop, "sep": sep, "text": t, "tw": _hung_tokens(t), "raw": raw,
                             "open": (not HUNG_TAIL_BAD_RE.search(t) and first != "" and first == t[:len(first)]
                                      and (_lower(first[0]) or bool(DIGIT0.match(first))))})
                if c:
                    at, sep = c.end(), c.group(0)
            n = len(segs)

            def head_of(k: int) -> str:
                return _delink(body[:segs[k]["start"] - len(segs[k]["sep"])])

            def kind_of(g: dict):
                if not (g["open"] and 2 <= len(g["tw"]) <= 40):
                    return None
                return _hung_desc_kind(g["tw"], g["raw"]) or _hung_part_kind(g["tw"])

            def gerunds(k: str, p: dict, g: dict) -> bool:
                # An -ing phrase after a part that opens or ends with an -ing word is a list of them ("learning new
                # languages, learning to cook, learning to stitch"; "Its price is listening, choosing ..."). An -ing
                # word with a noun after an article and one word is the second of two adjectives ("under a single,
                # appealing title").
                # Two -ing phrases joined by "and" after a part that ends in a short -ing phrase hang on one verb or
                # preposition: "Most of the work is finding an idea, drafting it and editing it".
                pw, gw = p["tw"], g["tw"]
                w1 = _at(gw, 1)
                return k in ("ing", "prep") and (
                    _is_ing(_at(pw, 0)) or _is_ing(_at(pw, len(pw) - 1))
                    or (_at(pw, len(pw) - 2) in HUNG_ARTICLE and w1 not in HUNG_CLOSED and not w1.endswith("ly"))
                    or (any(_is_ing(w) for w in pw[-4:])
                        and any(j > 0 and gw[j - 1] in HUNG_CONJ and _is_ing(w) for j, w in enumerate(gw))))

            if n >= 2:
                # The end: a phrase after the last separator of a complete sentence.
                g = segs[n - 1]
                k = kind_of(g)
                semi = _sep_class(g["sep"]) == ";"
                # Items set apart by semicolons are a list; after a semicolon an article mostly opens a clause of its
                # own ("...; the facts stay"); "my friend" at the end is direct address.
                ok = (k is not None
                      and not (semi and (any(_sep_class(x["sep"]) == ";" for x in segs[1:-1]) or g["tw"][0] in HUNG_DET))
                      and not (g["tw"][0] == "my" and len(g["tw"]) <= 3) and not gerunds(k, segs[n - 2], g))
                # A tail that opens with a quantifier and no article or number needs a clause before it: in "My
                # children and their friends, all come out to play" it is the verb of a list of subjects.
                op = _hung_opener(g["tw"]) if k == "measure" else None
                bare = (op is not None and not op["det"] and not op["num"]
                        and not _hung_clause(_hung_tokens(head_of(n - 1))))
                if ok and not bare and not (colon and _noun_list(head_of(n - 1))):
                    head = head_of(n - 1)
                    # A chain: "I'm Ilse Brandt, one of 2 developers at the Gazette, the daily paper of a town of
                    # 60,000 people". The two descriptions open differently: "It is the woman next door, the girl in
                    # the classroom, the stranger on the bus" is a list. After a verb the last part is its object and the
                    # first a description before it: "we found, 3 days past its date, a pallet of 96 jars of it".
                    p = segs[n - 2]
                    pk = None
                    h0 = _hung_tokens(head_of(n - 2))
                    last0 = h0[-1] if h0 else ""
                    after_verb = (last0 in HUNG_AUX or last0 in HUNG_PAST_ONLY or _is_weak_verb(last0)
                                  or _is_past_part(last0))
                    if (n >= 3 and _sep_class(p["sep"]) == "," and _sep_class(g["sep"]) == "," and len(p["tw"]) >= 4
                            and p["tw"][0] != g["tw"][0] and (p["tw"][0] in HUNG_DET or _is_num(p["tw"][0]))
                            and not _noun_list(head_of(n - 2)) and not after_verb):
                        pk = kind_of(p)
                    if pk in ("apposition", "measure") and _hung_head(head_of(n - 2), p["tw"]):
                        out.append((s0 + p["start"], s0 + p["end"], pk))
                        push(s0 + g["start"], s0 + g["end"], k)
                    elif _hung_head(head, g["tw"]):
                        push(s0 + g["start"], s0 + g["end"], k)
            # The middle: a phrase between two commas or two dashes after a noun, before the verb of that noun
            # ("Joss Whitcombe, the editor, said yes") or before ", and" with a clause ("4,500 are still missing,
            # mostly sports results and small ads, and somebody's first job was ...").
            for i in range(1, n - 1):
                g, nx = segs[i], segs[i + 1]
                if _sep_class(g["sep"]) != _sep_class(nx["sep"]) or _sep_class(g["sep"]) == ";":
                    continue
                k = kind_of(g)
                if k is None or gerunds(k, segs[i - 1], g):
                    continue
                # A short lowercase part before the noun side makes a list ("vinyl applicator, masking tape, ladder");
                # a quote or a bracket before it makes a quoted example ('("Joss Whitcombe, the editor, said yes")').
                if i >= 2 and segs[i - 1]["open"] and len(segs[i - 1]["tw"]) <= 3:
                    continue
                if HUNG_QUOTED_RE.search(segs[i - 1]["text"]):
                    continue
                # The quantifier of the noun before it again: a list of subjects ("every ship, every mod, will ...").
                pw = segs[i - 1]["tw"]
                if g["tw"][0] in HUNG_QUANT and _at(pw, len(pw) - 2) == g["tw"][0]:
                    continue
                part = k in ("ing", "past", "prep")
                ntw = nx["tw"]
                w, w1 = _at(ntw, 0), _at(ntw, 1)
                # Before the verb of the noun: a finite verb, or after a participle any word of an open class ("built
                # from billions of words, mark ..."), unless "and" follows it: "designed to snoop, listen and
                # emulate" is a list.
                r0 = _at(nx["raw"], 0)
                verb = _hung_noun_side(segs[i - 1]["tw"]) and (_hung_verb_start(ntw) or (
                    part and len(ntw) >= 2 and r0 != "" and _lower(r0[0]) and w not in HUNG_CLOSED
                    and not _is_ing(w) and not _is_num(w) and w1 not in HUNG_CONJ))
                # Before ", and" with a clause of its own after a clause: not a second verb of the same subject
                # ("..., and have since been rewarded") and not a list of -ing forms ("..., then waiting for ...").
                # The verb stands before any subordinator: "..., and a second line of work that will stay" ends a
                # list.
                rest = ntw[1:]
                sub = next((j for j, x in enumerate(rest) if x in HUNG_SUB), -1)
                joined = (w in HUNG_CONJ and w1 not in HUNG_AUX and w1 not in HUNG_PAST_ONLY and not _is_ing(w1)
                          and not _is_weak_verb(w1) and _hung_joined_clause(rest if sub < 0 else rest[:sub])
                          and _hung_clause(_hung_tokens(head_of(i))) and _hung_head(head_of(i), g["tw"]))
                if verb or joined:
                    push(s0 + g["start"], s0 + g["end"], k)
            if n == 1 and before is not None:
                # A fragment after a full stop: it opens with a number and goes on with one word and then a
                # preposition, a subordinator or its end ("3 days past its date", "About 40 a month"). "Three people
                # came" is a sentence.
                frag = _delink(body)
                if colon or HUNG_TAIL_BAD_RE.search(frag):
                    continue
                fm = HUNG_TOKEN_RE.search(frag)
                first = fm.group(0) if fm else ""
                tw = _hung_tokens(frag)
                if len(tw) < 3 or len(tw) > 12 or first != frag[:len(first)]:
                    continue
                op = _hung_opener(tw)
                if not op or not op["num"] or op["start"] >= len(tw):
                    continue
                w, nxt = tw[op["start"]], _at(tw, op["start"] + 1)
                if w in HUNG_PREP or w in HUNG_SUB or w in HUNG_DET or w in HUNG_PRON:
                    continue
                if nxt != "" and nxt not in HUNG_PREP and nxt not in HUNG_SUB:
                    continue
                if not _hung_description(tw, op) or len(_hung_tokens(before)) < 4 or ":" in before:
                    continue
                out.append((s0, s0 + len(body), "measure"))
    return sorted(out, key=lambda x: (x[0], x[1]))


def _hung_of(kinds: tuple):
    return lambda text: [(a, b) for a, b, k in hung_spans(text) if k in kinds]


def in_code_or_table(bl: list, offset: int) -> bool:
    """True when the offset lies inside a code block or a table, where markup rules do not look."""
    return any(b["start"] <= offset <= b["end"] and b["kind"] in ("code", "table") for b in bl)


# Rules in lab/patterns.json that are not regular expressions: "detector" names one of these.
DETECTORS = {"closing-no-new": closing_no_new, "wh-heading": wh_heading,
             "hung-on": _hung_of(("apposition", "measure")), "hung-on-ing": _hung_of(("ing", "past"))}
