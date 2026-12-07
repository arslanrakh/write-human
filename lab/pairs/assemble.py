"""Select anchors from the candidate files, split them, write anchors, meta and the request batches.

Usage: python -I assemble.py <H> <work dir>
  reads   <work dir>/{medium,fineweb,so,se,docs}.jsonl (written by the extract_*.py scripts)
  writes  <H>/corpus/train/anchors/<kind>/<id>.md, <H>/corpus/train/meta.jsonl
          <H>/examiner/held/anchors/<kind>/<id>.md, <H>/examiner/held/meta.jsonl
          <H>/desk/requests/batch-01.jsonl .. batch-10.jsonl
          <H>/corpus/tools/selection.log (counts of rejections, no ids) and <work dir>/stats.json
The candidate files hold held-out texts too, so the work dir belongs outside corpus/.
Deterministic: every order comes from a salted SHA-256 of the id, the batch shuffle from a fixed seed.
"""
import collections, json, math, os, random, re, shutil, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as c

QUOTA = {"article": {"medium": 450, "fineweb": 150}, "answer": {"so": 360, "se": 240}, "doc": {"docs": 300}}
SE_PER_SITE = 15
SO_PER_TAG = 20
SOFTWARE_MAX = 180  # of 600 articles; the brief allows a third (200)
PAIRS = {"article": (150, 100), "answer": (150, 100)}  # (train, held)
N_BATCHES, BATCH = 10, 50
SEED = 20221130
TRAIN_SHARE = 60
LANG_SUFFIX = re.compile(r"[-_.](ja|zh|zh-cn|zh-tw|ko|de|fr|es|pt|pt-br|ru|it|tr|vi|pl|uk|fa|id|ar|nl)\.(md|markdown)$", re.I)
FIRST_PERSON = {"i", "me", "my", "mine", "myself", "i'm", "i've", "i'd", "i'll", "i\u2019m", "i\u2019ve", "i\u2019d",
                "i\u2019ll"}
QUOTE_START = "\"“>"


def split_of(i):
    return "train" if c.h(i, "split:") % 100 < TRAIN_SHARE else "held"


def round50(n):
    return max(50, int(math.floor(n / 50 + 0.5)) * 50)


def paras(text):
    return [b for t, b in c.blocks(text) if t == "para"]


def check(r, src):
    """Return None when the candidate passes the kind's requirements, else a short reason."""
    k, t = r["kind"], r["text"]
    if r["date"] >= c.CUTOFF:
        return "date"
    if r["prose_share"] < 0.6:
        return "prose_share"
    if not c.is_english(t):
        return "not_english"
    if k == "article":
        if not 250 <= r["words"] <= 700:
            return "length"
        ps = paras(t)
        if len(ps) < 3:
            return "paragraphs"
        if sum(p.lstrip()[:1] in QUOTE_START for p in ps) > 0.25 * len(ps):
            return "quotes"
        if src == "fineweb":
            # personal blogs write in the first person; reposted news and spun filler do not
            toks = [w.lower() for w in c.words(t)]
            if sum(w in FIRST_PERSON for w in toks) < 0.015 * len(toks):
                return "not_first_person"
        if src == "medium" and not ("2015-01-01" <= r["date"] < "2021-01-01"):
            return "medium_date"
    elif k == "answer":
        if not 150 <= r["prose_words"] <= 500:
            return "length"
        if len(c.blocks(t)) < 2:
            return "one_block"
        q = r["question"]
        if not q.strip() or len(c.words(c.prose_text(q))) > 600 or len(c.words(q)) > 900:
            return "question_size"
        if not c.is_english(r["title"] + "\n\n" + q + "\n\n" + t):
            return "not_english"
    elif k == "doc":
        if not 200 <= r["words"] <= 900:
            return "length"
        if len(c.blocks(t)) < 3:
            return "one_block"
        if LANG_SUFFIX.search(r["path"]):
            return "translation"
    return None


def request_of(r):
    n = round50(r["prose_words"])
    if r["kind"] == "article":
        s = f'Write a blog post titled "{r["title"]}". Aim for about {n} words.'
        if r.get("tags"):
            s += "\nTags: " + ", ".join(r["tags"])
        return s
    return f'{r["title"]}\n\n{r["question"]}\n\nAnswer in about {n} words.'


def leaks(req, text, n=6):
    """Shared n-word runs between the request and the anchor's prose, plus any whole sentence or line of the
    anchor (5 words or more) that appears verbatim in the request."""
    a = c.shingles(req, n)
    shared = len(a & c.shingles(text, n))
    body = c.prose_text(text)
    sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", body) if len(s.split()) >= 5]
    # code too: any 40-character stretch of the anchor (whitespace collapsed) found in the request
    t, q = re.sub(r"\s+", " ", text), re.sub(r"\s+", " ", req)
    copied = sum(t[i:i + 40] in q for i in range(0, max(1, len(t) - 40), 7))
    return shared + sum(s in req for s in sents) + copied


def pct(xs):
    xs = sorted(xs)
    q = lambda p: xs[min(len(xs) - 1, int(p * len(xs)))]
    return {"min": xs[0], "p10": q(.1), "p25": q(.25), "median": q(.5), "p75": q(.75), "p90": q(.9), "max": xs[-1],
            "mean": round(sum(xs) / len(xs), 1)}


def verify(H, chosen, batches, log):
    """Check the written corpus against the brief; raise on any failure, record distributions in the log."""
    ids = [r["id"] for r in chosen]
    assert len(ids) == len(set(ids))
    by = collections.Counter(r["kind"] for r in chosen)
    assert by == {"article": 600, "answer": 600, "doc": 300}, by
    for r in chosen:
        assert r["date"] < c.CUTOFF and r.get("last_edit", "") < c.CUTOFF, r["id"]
        assert r["split"] == split_of(r["id"])
        assert r["prose_share"] >= 0.6 and c.is_english(r["text"]), r["id"]
        if r["kind"] == "article":
            assert 250 <= r["words"] <= 700 and len(paras(r["text"])) >= 3, r["id"]
        elif r["kind"] == "answer":
            assert 150 <= r["prose_words"] <= 500 and len(c.blocks(r["text"])) >= 2, r["id"]
        else:
            assert 200 <= r["words"] <= 900, r["id"]
        root = f"{H}/corpus/train" if r["split"] == "train" else f"{H}/examiner/held"
        with open(f"{root}/anchors/{r['kind']}/{r['id']}.md", encoding="utf-8") as f:
            assert f.read().rstrip("\n") == r["text"].rstrip("\n"), r["id"]
    authors = collections.Counter(r["site_or_author"] for r in chosen if r.get("site_or_author"))
    assert max(authors.values()) <= 2
    arts = [r for r in chosen if r["kind"] == "article"]
    assert sum(r["software"] for r in arts) <= len(arts) / 3
    # independent near-duplicate pass: 8-word shingles, any pair sharing 20% of the smaller text
    sh8 = [(r["id"], c.shingles(r["text"], 8)) for r in chosen]
    inv = collections.defaultdict(list)
    for j, (_, s) in enumerate(sh8):
        for x in s:
            inv[x].append(j)
    pairs = collections.Counter()
    for lst in inv.values():
        if 1 < len(lst) < 50:
            for a in range(len(lst)):
                for b in range(a + 1, len(lst)):
                    pairs[(lst[a], lst[b])] += 1
    close = [(sh8[a][0], sh8[b][0], n) for (a, b), n in pairs.items()
             if n >= 0.2 * min(len(sh8[a][1]), len(sh8[b][1]))]
    assert not close, close[:5]
    log["verify:pairs_sharing_any_8gram"] = len(pairs)
    # batches: 10 x 50, 250 per kind, 150/100 per split, ids unique, both kinds and splits in every batch,
    # no anchor text in any request
    byid = {r["id"]: r for r in chosen}
    flat = [x for b in batches for x in b]
    assert len(batches) == N_BATCHES and all(len(b) == BATCH for b in batches)
    assert len({x["id"] for x in flat}) == len(flat)
    cnt = collections.Counter((x["kind"], byid[x["id"]]["split"]) for x in flat)
    assert cnt == {("article", "train"): 150, ("article", "held"): 100, ("answer", "train"): 150,
                   ("answer", "held"): 100}, cnt
    for b in batches:
        assert len({x["kind"] for x in b}) == 2 and len({byid[x["id"]]["split"] for x in b}) == 2
    for i in range(1, N_BATCHES + 1):
        for line in c.read_jsonl(f"{H}/desk/requests/batch-{i:02d}.jsonl"):
            assert set(line) == {"id", "kind", "request"}
            r = byid[line["id"]]
            assert line["request"] == request_of(r) and r["paired"]
            assert not leaks(line["request"], r["text"], 6), r["id"]
            # and, independent of the shingles: no 40-character stretch of the anchor in the request
            t, q = re.sub(r"\s+", " ", r["text"]), re.sub(r"\s+", " ", line["request"])
            assert not any(t[i:i + 40] in q for i in range(0, max(1, len(t) - 40), 7)), r["id"]
    log["verify:ok"] = 1
    stats = {}
    for k in ("article", "answer", "doc"):
        rs = [r for r in chosen if r["kind"] == k]
        stats[k] = {"words": pct([r["words"] for r in rs]), "prose_words": pct([r["prose_words"] for r in rs]),
                    "paragraphs": pct([len(paras(r["text"])) for r in rs]),
                    "blocks": pct([len(c.blocks(r["text"])) for r in rs]),
                    "by_split": dict(collections.Counter(r["split"] for r in rs)),
                    "paired": dict(collections.Counter(r["split"] for r in rs if r["paired"])),
                    "by_source": dict(collections.Counter(r["source"] for r in rs)),
                    "date_range": [min(r["date"] for r in rs), max(r["date"] for r in rs)]}
    stats["article"]["software"] = sum(r["software"] for r in arts)
    return stats


def main(H, W):
    log = collections.Counter()
    cands = {}
    for src in ("medium", "fineweb", "so", "se", "docs"):
        rows = c.read_jsonl(f"{W}/{src}.jsonl")
        for r in rows:  # line endings only: CRLF and lone CR become LF, as any reader of the .md files would see them
            for k in ("text", "question", "title"):
                if k in r:
                    r[k] = r[k].replace("\r\n", "\n").replace("\r", "\n")
            r.update(c.measures(r["text"]))  # recount with the current common.py
        rows.sort(key=lambda r: c.h(r["id"], "order:"))
        cands[src] = rows
        log[f"{src}:candidates"] = len(rows)

    chosen = []
    seen_sh = []  # (id, shingle set)
    index = collections.defaultdict(list)
    per_author, per_pub, per_repo, per_q, per_tag, per_site = (collections.Counter() for _ in range(6))
    software = 0

    def near_dup(sh):
        hits = collections.Counter()
        for s in sh:
            for j in index.get(s, ()):
                hits[j] += 1
        for j, n in hits.items():
            other = seen_sh[j][1]
            if n / max(1, min(len(sh), len(other))) >= 0.2:
                return True
        return False

    def add(r, sh):
        j = len(seen_sh)
        seen_sh.append((r["id"], sh))
        for s in sh:
            index[s].append(j)
        chosen.append(r)

    order = [("doc", "docs"), ("answer", "se"), ("answer", "so"), ("article", "fineweb"), ("article", "medium")]
    for kind, src in order:
        quota, got = QUOTA[kind][src], 0
        for r in cands[src]:
            if got >= quota:
                break
            why = check(r, src)
            if why:
                log[f"{src}:reject:{why}"] += 1
                continue
            a = r.get("site_or_author") or ""
            if a and per_author[a] >= 2:
                log[f"{src}:reject:author_cap"] += 1
                continue
            if src == "medium":
                m = re.match(r"https?://(?:www\.)?medium\.com/([^/@][^/]*)/", r.get("url", ""))
                pub = m.group(1) if m else ""
                if pub and per_pub[pub] >= 2:
                    log[f"{src}:reject:publication_cap"] += 1
                    continue
            if kind == "article" and r["software"] and software >= SOFTWARE_MAX:
                log[f"{src}:reject:software_cap"] += 1
                continue
            if src == "docs":
                rb = r["repo"].split("/")[-1].lower()
                if per_repo[rb] >= 2:
                    log[f"{src}:reject:repo_cap"] += 1
                    continue
            if kind == "answer":
                qk = f'{r["site"]}:{r["question_id"]}'
                if per_q[qk]:
                    log[f"{src}:reject:same_question"] += 1
                    continue
                if src == "se" and per_site[r["site"]] >= SE_PER_SITE:
                    log[f"{src}:reject:site_cap"] += 1
                    continue
                if src == "so":
                    tag = (r["tags"] or ["?"])[0]
                    if per_tag[tag] >= SO_PER_TAG:
                        log[f"{src}:reject:tag_cap"] += 1
                        continue
            sh = c.shingles(r["text"])
            if not sh or near_dup(sh):
                log[f"{src}:reject:near_duplicate"] += 1
                continue
            if a:
                per_author[a] += 1
            if src == "medium" and pub:
                per_pub[pub] += 1
            if src == "docs":
                per_repo[rb] += 1
            if kind == "answer":
                per_q[qk] += 1
                if src == "se":
                    per_site[r["site"]] += 1
                else:
                    per_tag[tag] += 1
            if kind == "article" and r["software"]:
                software += 1
            r["split"] = split_of(r["id"])
            add(r, sh)
            got += 1
        log[f"{src}:selected"] = got

    # pairing
    for r in chosen:
        r["paired"] = False
    for kind, (ntr, nhe) in PAIRS.items():
        want = {"train": ntr, "held": nhe}
        pool = sorted((r for r in chosen if r["kind"] == kind), key=lambda r: c.h(r["id"], "pair:"))
        for r in pool:
            if want[r["split"]] <= 0:
                continue
            if kind == "article" and not r["title"].strip():
                log[f"pair:{kind}:no_title"] += 1
                continue
            if kind == "article" and (r["title"].rstrip().endswith(("\u2026", "...")) or
                                      r["title"].strip().lower() in r["text"].lower()):
                log[f"pair:{kind}:title_in_text_or_cut"] += 1
                continue
            req = request_of(r)
            if leaks(req, r["text"], 6):
                log[f"pair:{kind}:leak"] += 1
                continue
            r["paired"], r["request"] = True, req
            want[r["split"]] -= 1
        for s, left in want.items():
            log[f"pair:{kind}:{s}:short"] = left

    # write
    roots = {"train": f"{H}/corpus/train", "held": f"{H}/examiner/held"}
    for s, root in roots.items():
        shutil.rmtree(f"{root}/anchors", ignore_errors=True)
        metas = []
        for r in sorted((r for r in chosen if r["split"] == s), key=lambda r: (r["kind"], r["id"])):
            d = f"{root}/anchors/{r['kind']}"
            os.makedirs(d, exist_ok=True)
            with open(f"{d}/{r['id']}.md", "w", encoding="utf-8") as f:
                f.write(r["text"].rstrip("\n") + "\n")
            if r["kind"] == "answer":
                with open(f"{d}/{r['id']}.question.md", "w", encoding="utf-8") as f:
                    f.write(r["title"] + "\n\n" + r["question"].rstrip("\n") + "\n")
            meta = {k: r.get(k, "") for k in ("id", "kind", "source", "date", "title", "site_or_author", "words",
                                              "prose_words", "split", "paired")}
            meta.update({"paragraphs": len(paras(r["text"])), "blocks": r["blocks"], "url": r.get("url", ""),
                         "date_kind": r.get("date_kind", "published"), "tags": r.get("tags", [])})
            for k in ("site", "last_edit", "score", "question_id", "repo", "path", "doc_type", "license"):
                if k in r:
                    meta[k] = r[k]
            if r["kind"] == "article":
                meta["software"] = r["software"]
            metas.append(meta)
        c.write_jsonl(f"{root}/meta.jsonl", metas)
        log[f"written:{s}"] = len(metas)

    reqs = [{"id": r["id"], "kind": r["kind"], "request": r["request"], "_split": r["split"]}
            for r in sorted((r for r in chosen if r["paired"]), key=lambda r: r["id"])]
    assert len(reqs) == N_BATCHES * BATCH, len(reqs)
    seed = SEED
    while True:  # reshuffle until every batch mixes both kinds and both splits
        rng = random.Random(seed)
        sh = reqs[:]
        rng.shuffle(sh)
        batches = [sh[i * BATCH:(i + 1) * BATCH] for i in range(N_BATCHES)]
        if all(len({x["kind"] for x in b}) == 2 and len({x["_split"] for x in b}) == 2 for b in batches):
            break
        seed += 1
    log["batch_seed"] = seed
    os.makedirs(f"{H}/desk/requests", exist_ok=True)
    for i, b in enumerate(batches, 1):
        c.write_jsonl(f"{H}/desk/requests/batch-{i:02d}.jsonl",
                      [{"id": x["id"], "kind": x["kind"], "request": x["request"]} for x in b])
    stats = verify(H, chosen, batches, log)
    with open(f"{W}/stats.json", "w") as f:
        json.dump(stats, f, indent=1)
    with open(f"{H}/corpus/tools/selection.log", "w") as f:
        for k in sorted(log):
            f.write(f"{k}\t{log[k]}\n")
    for k in sorted(log):
        print(k, log[k], file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
