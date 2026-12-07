"""Stage 1c: words and phrases of current models that the pack lacks.

uv run --with numpy --with wordfreq python -I new_units.py <docs.jsonl> <pack en.json> <clone lab dir> <work dir>
    <out dir> <mode: all | est>

Model side: the Claude mirrors (corpus/train) and the Opus posts of tweets-v5 (ai_opus_std, ai_opus_casual).
Units are lemma n-grams of 1 to 4 words built as the lab builds them (lab/build.py units_of): words of one segment
(lab/textspec.py, on masked text), lemma from the pack's form table (the mapping the CLI uses), a name (ALLCAPS, or
Capitalized inside a segment) breaks the unit. Every n-gram counts, as in the lab. Occurrences inside copied
ranges are left out.

Candidate: in at least 8 model texts, from at least 2 of the models opus, sonnet, haiku, fable (the posts count
as opus), and not a pack entry at error or warning level in levels_en.tsv.

Human norm (pre-2022 only): all Claude-corpus anchors (paired, unpaired, docs), the human side of cleaned LLMTrace
and of HAP-E; for single words the rate is raised to the wordfreq frequency of the lemma's forms where higher, as
in the lab. The tweets' human side (2026) is only shown.

Test (the lab's): lb = log2(rate_M / rate_H) - 1.645 sqrt(1/c_M + 1/(c_H + 0.5)) / ln 2, rate_H = (c_H + 0.5) / N_H.
Passes when lb >= 1, the matched test on the new pairs does not contradict (pairs where only the mirror has it >=
pairs where only the anchor has it), it is spread (dispersion >= 0.4 over model texts, the lab's DISP_MIN) and
comes from at least 5 topics (anchor ids or tweet notes).
Score for the level (same logic as pack_cap_ub_noskel): min(lb, log2 of the one-sided 95% upper bound of the rate
ratio on the paired texts); level from the error and warning score cut-offs in <work>/levels_summary.json.

mode est: model texts and anchors of the check split are left out of the mining and of the norm, so that the
check-split Claude texts can measure what the new units add without having chosen them.
"""
import collections
import csv
import hashlib
import json
import math
import multiprocessing as mp
import re
import sys

import numpy as np

docs_path, pack_path, lab_dir, work, out_dir, mode = sys.argv[1:7]
sys.path.insert(0, lab_dir)
import textspec as ts  # noqa: E402

MIN_TEXTS, MIN_MODELS, MIN_TOPICS, DISP_MIN = 8, 2, 5, 0.4
FORMS = None


def init(pack_path_):
    global FORMS
    FORMS = json.load(open(pack_path_, encoding="utf-8"))["forms"]


def cp_ranges(text, copied):
    """UTF-16 ranges to code point ranges."""
    if not copied:
        return []
    u, acc = [], 0
    for i, ch in enumerate(text):
        u.append(acc)
        acc += 2 if ord(ch) > 0xFFFF else 1
    u.append(acc)
    import bisect
    return [(bisect.bisect_left(u, a), bisect.bisect_left(u, b)) for a, b in copied]


def grams(text, copied=()):
    """Counter of lemma n-grams (1..4) and the number of words, with spans inside copied ranges left out."""
    masked = ts.mask(text)
    cr = cp_ranges(text, copied)
    c = collections.Counter()
    nwords = 0
    for seg in ts.segments(masked):
        lem = []
        for j, (s, e, w) in enumerate(seg):
            k = ts.key(w)
            name = (len(w) > 1 and w.isupper()) or (j > 0 and w[0].isupper())
            lemma = None if name else ts.lemma_of(k, FORMS)
            lem.append(None if lemma == "\u0000" else lemma)
            if not any(a <= s < b for a, b in cr):
                nwords += 1
        for n in range(1, 5):
            for i in range(len(lem) - n + 1):
                g = lem[i:i + n]
                if None in g:
                    continue
                if cr and any(seg[i][0] < b and seg[i + n - 1][1] > a for a, b in cr):
                    continue
                c[" ".join(g)] += 1
    return c, nwords


def count_task(args):
    texts, cand = args
    occ = collections.Counter(); docs = collections.Counter(); N = 0
    for t in texts:
        g, n = grams(t)
        N += n
        for u, k in g.items():
            if u in cand:
                occ[u] += k
                docs[u] += 1
    return occ, docs, N


def main():
    init(pack_path)
    meta = [json.loads(l) for l in open(docs_path, encoding="utf-8")]
    summary = json.load(open(f"{work}/levels_summary.json"))
    cut_err, cut_warn = summary["cut_error_score"], summary["cut_warning_score"]
    levels = {}
    with open(f"{work}/tables/levels_en.tsv", encoding="utf-8") as f:
        for r in csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE):
            if r["block"] == "pack" and r["kind"] in ("word", "phrase"):
                levels[r["key"]] = r["level"]
    use = (lambda d: d["split"] == "est") if mode == "est" else (lambda d: d["split"] in ("est", "chk"))

    # ---------------------------------------------------------------- model side
    model_docs = []
    for i, d in enumerate(meta):
        if d["side"] != "M":
            continue
        if d["corpus"] == "claude" and use(d):
            model_docs.append((i, d["model"].replace("claude-", ""), d["model"].replace("claude-", ""), d))
        elif d["corpus"] == "tweets":
            model_docs.append((i, "opus", d["model"], d))
    per_doc = []
    occ = collections.Counter(); texts = collections.Counter()
    by_model = collections.defaultdict(collections.Counter)  # (unit) -> label -> occ
    tx_model = collections.defaultdict(collections.Counter)
    models_of = collections.defaultdict(set); topics_of = collections.defaultdict(set)
    NL = 0; lengths = []
    for i, model, label, d in model_docs:
        g, n = grams(d["text"], d.get("copied", []))
        NL += n; lengths.append(n)
        per_doc.append((i, g, n))
        for u, k in g.items():
            occ[u] += k; texts[u] += 1
            by_model[u][label] += k; tx_model[u][label] += 1
            models_of[u].add(model); topics_of[u].add(d["topic"])
    cand = {u for u in texts if texts[u] >= MIN_TEXTS and len(models_of[u]) >= MIN_MODELS and levels.get(u) not in ("error", "warning")}
    print("model texts", len(model_docs), "words", NL, "candidates", len(cand), file=sys.stderr)

    # dispersion over model texts (lab: documents containing u / documents expected under Poisson)
    lengths = np.array(lengths, float)
    b = np.floor(np.log2(lengths + 1)).astype(int)
    nb = np.bincount(b, minlength=48); lbk = np.bincount(b, weights=lengths, minlength=48)

    def dispersion(c, df):
        r = c / max(NL, 1)
        exp = sum(n_b * (1 - math.exp(-r * l_b / n_b)) for n_b, l_b in zip(nb, lbk) if n_b)
        return df / max(exp, 1e-9)

    # ---------------------------------------------------------------- human norm and tweets' human side
    norm_docs = [d["text"] for d in meta if d["side"] == "H" and d["corpus"] in ("llmtrace", "hape", "claude")
                 and (d["corpus"] != "claude" or use(d)) and d["split"] in ("est", "chk")]
    if mode == "est":
        norm_docs = [d["text"] for d in meta if d["side"] == "H" and d["corpus"] in ("llmtrace", "hape", "claude")
                     and (d["split"] == "est" or d["corpus"] != "claude") and d["split"] in ("est", "chk")]
    tweet_h = [d["text"] for d in meta if d["side"] == "H" and d["corpus"] == "tweets"]
    chunks = [norm_docs[i::32] for i in range(32)]
    with mp.Pool(8, initializer=init, initargs=(pack_path,)) as pool:
        res = pool.map(count_task, [(c, cand) for c in chunks])
    H = collections.Counter(); HD = collections.Counter(); NH = 0
    for o, dd, n in res:
        H.update(o); HD.update(dd); NH += n
    T, TD, NT = count_task((tweet_h, cand))
    print("human norm words", NH, "tweets human words", NT, file=sys.stderr)

    # wordfreq for single words: forms of the lemma from the pack's table
    from wordfreq import word_frequency
    forms_of = collections.defaultdict(set)
    table = json.load(open(pack_path, encoding="utf-8"))["forms"]
    for form, lemma in table.items():
        if ts.lemma_of(form, table) == lemma:  # a contraction is not a form of the word it was folded into
            forms_of[lemma].add(form)

    def wf(lemma):
        return sum(word_frequency(f, "en") for f in (forms_of.get(lemma) or {lemma}))

    # ---------------------------------------------------------------- matched test on the new pairs
    anchors = {d["topic"]: (i, d) for i, d in enumerate(meta) if d["corpus"] == "claude" and d["side"] == "H"}
    pair_b = collections.Counter(); pair_c = collections.Counter(); pm = collections.Counter(); ph = collections.Counter()
    Wm = Wh = 0
    anchor_cache = {}
    npairs = 0
    for i, g, n in per_doc:
        d = meta[i]
        if d["corpus"] != "claude":
            continue
        npairs += 1
        ai, ad = anchors[d["topic"]]
        if ai not in anchor_cache:
            anchor_cache[ai] = grams(ad["text"])
        ga, na = anchor_cache[ai]
        Wm += n; Wh += na
        for u in cand:
            x, y = g.get(u, 0), ga.get(u, 0)
            if x and not y:
                pair_b[u] += 1
            elif y and not x:
                pair_c[u] += 1
            pm[u] += x; ph[u] += y

    # ---------------------------------------------------------------- table
    rows = []
    labels = ["opus", "sonnet", "haiku", "fable", "ai_opus_std", "ai_opus_casual"]
    for u in cand:
        n = u.count(" ") + 1
        c = occ[u]
        rate_L = c / NL
        rate_H = (H[u] + 0.5) / NH
        wfr = wf(u) if n == 1 else 0.0
        rate_H_used = max(rate_H, wfr)
        cH_eff = rate_H_used * NH - 0.5 if rate_H_used > rate_H else H[u]
        ratio = rate_L / rate_H_used
        lb = math.log2(ratio) - 1.645 * math.sqrt(1 / c + 1 / (cH_eff + 0.5)) / math.log(2)
        b, cc = pair_b[u], pair_c[u]
        mcn_lb = math.exp(math.log((b + 0.5) / (cc + 0.5)) - 1.645 * math.sqrt(1 / (b + 0.5) + 1 / (cc + 0.5)))
        rr_p = ((pm[u] + 0.5) / max(Wm, 1)) / ((ph[u] + 0.5) / max(Wh, 1))
        ub_p = rr_p * math.exp(1.645 * math.sqrt(1 / (pm[u] + 0.5) + 1 / (ph[u] + 0.5)))
        score = min(lb, math.log2(ub_p))
        disp = dispersion(c, texts[u])
        ok = lb >= 1 and b >= cc and disp >= DISP_MIN and len(topics_of[u]) >= MIN_TOPICS
        level = ("error" if score >= cut_err else "warning" if score >= cut_warn else "silent") if ok else ""
        rows.append({
            "key": u, "n": n, "pack_level": levels.get(u, "absent"), "model_occ": c, "model_texts": texts[u],
            "models": len(models_of[u]), "topics": len(topics_of[u]),
            **{f"{lab}_occ": by_model[u][lab] for lab in labels}, **{f"{lab}_texts": tx_model[u][lab] for lab in labels},
            "model_per_1000": round(1000 * rate_L, 4), "human_occ": H[u], "human_texts": HD[u],
            "human_per_1000": round(1000 * H[u] / NH, 5), "wordfreq_per_1000": round(1000 * wfr, 5) if n == 1 else "",
            "ratio": round(ratio, 2), "lb_log2": round(lb, 3),
            "pairs_only_model": b, "pairs_only_human": cc, "pairs_mcnemar_lb": round(mcn_lb, 3),
            "paired_model_occ": pm[u], "paired_human_occ": ph[u], "paired_rr": round(rr_p, 3), "paired_ub": round(ub_p, 3),
            "dispersion": round(disp, 3), "tweets_human_occ": T[u], "tweets_human_per_1000": round(1000 * T[u] / max(NT, 1), 4),
            "score": round(score, 3), "passes": "yes" if ok else "no", "proposed_level": level,
        })
    rows.sort(key=lambda r: (r["passes"] != "yes", -r["score"], r["key"]))
    # examples for the 150 strongest passing units
    top = [r for r in rows if r["passes"] == "yes"][:150]
    want = {r["key"] for r in top}
    ex = collections.defaultdict(list)
    for i, model, label, d in model_docs:
        if not want:
            break
        t = d["text"]
        masked = ts.mask(t)
        for seg in ts.segments(masked):
            lem = []
            for j, (s, e, w) in enumerate(seg):
                k = ts.key(w)
                name = (len(w) > 1 and w.isupper()) or (j > 0 and w[0].isupper())
                lm = None if name else ts.lemma_of(k, FORMS)
                lem.append(None if lm == "\u0000" else lm)
            for n in range(1, 5):
                for a in range(len(lem) - n + 1):
                    g = lem[a:a + n]
                    if None in g:
                        continue
                    u = " ".join(g)
                    if u in want and len(ex[u]) < 2 and all(x[0] != i for x in ex[u]):
                        s, e = seg[a][0], seg[a + n - 1][1]
                        lo = max(t.rfind(". ", 0, s), t.rfind("\n", 0, s)) + 1
                        hi = min([x for x in (t.find(". ", e), t.find("\n", e)) if x >= 0] or [len(t)])
                        lo = max(lo, s - 200); hi = min(hi + 1, e + 200)
                        sent = (t[lo:s] + "[[" + t[s:e] + "]]" + t[e:hi]).replace("\t", " ").replace("\n", " ").strip()
                        ex[u].append((i, model, f"[{label}] {sent}"))
                        if len(ex[u]) == 2:
                            want.discard(u)
    for r in rows:
        e = [x[2] for x in ex.get(r["key"], [])] if r["key"] in {t["key"] for t in top} else []
        r["example_1"] = e[0] if e else ""
        r["example_2"] = e[1] if len(e) > 1 else ""
    cols = list(rows[0].keys())
    with open(f"{out_dir}/new_units.tsv", "w", encoding="utf-8") as f:
        f.write(f"# mode {mode}: model texts {len(model_docs)} ({NL} words), human norm {NH} words, paired texts {npairs} ({Wm} model / {Wh} human words), tweets human {NT} words\n")
        f.write("\t".join(cols) + "\n")
        for r in rows:
            f.write("\t".join(str(r[c]) for c in cols) + "\n")
    json.dump({"mode": mode, "model_texts": len(model_docs), "model_words": NL, "human_norm_words": NH, "pairs": npairs,
               "candidates": len(rows), "passing": sum(r["passes"] == "yes" for r in rows),
               "levels": collections.Counter(r["proposed_level"] for r in rows if r["passes"] == "yes")},
              open(f"{out_dir}/new_units_summary.json", "w"), indent=1)
    print(open(f"{out_dir}/new_units_summary.json").read())


if __name__ == "__main__":
    main()
