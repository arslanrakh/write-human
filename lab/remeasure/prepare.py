"""Builds the matched document set from the raw downloads.

Usage (from anywhere; paths are arguments):
  uv run --with pyarrow python -I prepare.py <raw dir> <out docs.jsonl> [<claude train dir> <tweets jsonl>]

LLMTrace train (English): topics with one human row and at least one ai row written from scratch
(prompt_type == "create"); poetry is left out. HAP-E: for each opening (seed) the human continuation (chunk 2)
and the continuations by the four instruction-tuned models. Base (non-instruct) Llama models are left out.

Every document gets: corpus, stype (type of text), topic (LLMTrace topic_id or HAP-E seed), side (H or M),
model, family (the lab's family_of rules), split (est or chk: a fifth of the topics by hash), hape_build (the
seed was in the original pack build, hash < 40, see lab/build.py PUBLIC_PCT).
A topic is kept only when both sides have at least MIN_WORDS whitespace words.

Stage 1b additions:
- copied: character ranges (UTF-16 offsets) of a model text that repeat the human text of its topic word for word
  (copies.py: runs of 8 or more words). LLMTrace model texts are compared with the human text of the topic, HAP-E
  model texts with the opening they continued (chunk 1) and the human continuation, Claude mirrors with their
  anchor, Opus posts with the human post of the same note. Counting leaves these ranges out.
- corpus "claude" (corpus/train): anchors listed in meta.jsonl (paired and unpaired, kinds article, answer and
  doc) and the mirrors of Claude Opus, Sonnet, Haiku and Fable; stype = kind; split by hash of the anchor id.
  nomarkup = true for articles (human articles have no markup at all), so Markdown rules are not counted there.
- corpus "tweets" (materials/tweets-v5): human, ai_opus_std and ai_opus_casual; split "aside": reported on its own,
  never part of the estimates or of any human norm.
"""
import collections
import hashlib
import json
import sys

import os

import pyarrow.parquet as pq

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from copies import copied_spans  # noqa: E402

MIN_WORDS = 20
HAPE_MODELS = ["gpt-4o-2024-08-06", "gpt-4o-mini-2024-07-18", "llama-3-70B-Instruct", "llama-3-8B-Instruct"]

# Same rules as lab/build.py of the original (FAMILY_RULES, family_of).
FAMILY_RULES = [("deepseek", "deepseek"), ("gigachat", "sber"), ("yandex", "yandex"), ("qwen", "qwen"), ("qwq", "qwen"),
                ("llama", "meta"), ("gemma", "google"), ("gemini", "google"), ("ministral", "mistral"), ("mistral", "mistral"),
                ("mixtral", "mistral"), ("command", "cohere"), ("c4ai", "cohere"), ("01-ai", "01ai"), ("yi-", "01ai"),
                ("dbrx", "databricks"), ("claude", "anthropic"), ("phi", "microsoft"), ("gpt", "openai"), ("o1", "openai"), ("o3", "openai")]


def family_of(model):
    m = (model or "").lower()
    fam = next((f for key, f in FAMILY_RULES if key in m), m or "unknown")
    # unknown names are a family of their own in the lab; shorten them for the tables
    return {"zai-org/glm-4-32b-0414": "zhipu", "tiiuae/falcon3-10b-instruct": "falcon"}.get(fam, fam)


def split_of(corpus, topic):
    return "chk" if int(hashlib.md5(f"remeasure:{corpus}:{topic}".encode()).hexdigest(), 16) % 5 == 0 else "est"


def hape_build(seed):
    return int(hashlib.md5(f"hape:{seed}".encode()).hexdigest(), 16) % 100 < 40


def nw(t):
    return len(t.split())


def main():
    raw, out_path = sys.argv[1], sys.argv[2]
    claude_dir = sys.argv[3] if len(sys.argv) > 3 else None
    tweets_path = sys.argv[4] if len(sys.argv) > 4 else None
    copied_words = collections.Counter()
    out = open(out_path, "w", encoding="utf-8")
    n = collections.Counter()
    # LLMTrace
    topics = collections.defaultdict(lambda: {"H": [], "M": []})
    with open(f"{raw}/llmtrace/train.jsonl", encoding="utf-8") as f:
        for line in f:
            d = json.loads(line)
            if d.get("lang") != "eng" or d.get("data_type") == "poetry":
                continue
            if d["label"] == "ai" and d.get("prompt_type") != "create":
                continue
            if nw(d["text"]) < MIN_WORDS:
                continue
            topics[d["topic_id"]]["H" if d["label"] == "human" else "M"].append(d)
    for tid in sorted(topics):
        v = topics[tid]
        if not v["H"] or not v["M"]:
            continue
        for side in ("H", "M"):
            for d in v[side]:
                model = "human" if side == "H" else d["model"]
                cp, nc = copied_spans(d["text"], [h["text"] for h in v["H"]]) if side == "M" else ([], 0)
                copied_words[("llmtrace", d["data_type"], "copied")] += nc
                copied_words[("llmtrace", d["data_type"], "words")] += nw(d["text"]) if side == "M" else 0
                copied_words[("llmtrace", d["data_type"], "docs_with_copies")] += nc > 0
                rec = {"corpus": "llmtrace", "stype": d["data_type"], "topic": tid, "side": side, "model": model,
                       "family": "human" if side == "H" else family_of(model), "split": split_of("llmtrace", tid),
                       "hape_build": False, "copied": cp, "text": d["text"]}
                out.write(json.dumps(rec, ensure_ascii=False) + "\n")
                n[("llmtrace", side)] += 1
    # HAP-E
    human, opening = {}, {}
    for r in pq.read_table(f"{raw}/hape/hape-text_human-chunk-1.parquet").to_pylist():
        opening[r["doc_id"].split("@")[0]] = r["text"] or ""
    for r in pq.read_table(f"{raw}/hape/hape-text_human-chunk-2.parquet").to_pylist():
        human[r["doc_id"].split("@")[0]] = r["text"] or ""
    llm = collections.defaultdict(list)
    for m in HAPE_MODELS:
        for r in pq.read_table(f"{raw}/hape/hape-text_{m}.parquet").to_pylist():
            llm[r["doc_id"].split("@")[0]].append((m, r["text"] or ""))
    for seed in sorted(human):
        h = human[seed]
        ms = [(m, t) for m, t in llm.get(seed, []) if nw(t) >= MIN_WORDS]
        if nw(h) < MIN_WORDS or not ms:
            continue
        genre = seed.split("_")[0]
        base = {"corpus": "hape", "stype": genre, "topic": seed, "split": split_of("hape", seed), "hape_build": hape_build(seed)}
        out.write(json.dumps({**base, "side": "H", "model": "human", "family": "human", "copied": [], "text": h}, ensure_ascii=False) + "\n")
        n[("hape", "H")] += 1
        for m, t in ms:
            cp, nc = copied_spans(t, [opening.get(seed, ""), h])
            copied_words[("hape", genre, "copied")] += nc
            copied_words[("hape", genre, "words")] += nw(t)
            copied_words[("hape", genre, "docs_with_copies")] += nc > 0
            out.write(json.dumps({**base, "side": "M", "model": m, "family": family_of(m), "copied": cp, "text": t}, ensure_ascii=False) + "\n")
            n[("hape", "M")] += 1
    if claude_dir:
        meta = [json.loads(l) for l in open(f"{claude_dir}/meta.jsonl", encoding="utf-8")]
        anchors = {}
        for d in meta:
            t = open(f"{claude_dir}/anchors/{d['kind']}/{d['id']}.md", encoding="utf-8").read()
            anchors[d["id"]] = t
            base = {"corpus": "claude", "stype": d["kind"], "topic": d["id"], "split": split_of("claude", d["id"]),
                    "hape_build": False, "nomarkup": d["kind"] == "article", "paired": bool(d.get("paired"))}
            out.write(json.dumps({**base, "side": "H", "model": "human", "family": "human", "copied": [], "text": t}, ensure_ascii=False) + "\n")
            n[("claude", "H")] += 1
        kinds = {d["id"]: d["kind"] for d in meta}
        for d in (json.loads(l) for l in open(f"{claude_dir}/mirrors.jsonl", encoding="utf-8")):
            t = open(f"{claude_dir}/mirrors/{d['model']}/{d['id']}.md", encoding="utf-8").read()
            cp, nc = copied_spans(t, [anchors[d["id"]]])
            copied_words[("claude", d["kind"], "copied")] += nc
            copied_words[("claude", d["kind"], "words")] += nw(t)
            copied_words[("claude", d["kind"], "docs_with_copies")] += nc > 0
            base = {"corpus": "claude", "stype": kinds[d["id"]], "topic": d["id"], "split": split_of("claude", d["id"]),
                    "hape_build": False, "nomarkup": kinds[d["id"]] == "article", "paired": True}
            out.write(json.dumps({**base, "side": "M", "model": f"claude-{d['model']}", "family": "anthropic", "copied": cp, "text": t}, ensure_ascii=False) + "\n")
            n[("claude", "M")] += 1
    if tweets_path:
        rows = [json.loads(l) for l in open(tweets_path, encoding="utf-8")]
        hum = {r["group_id"]: r["text"] for r in rows if r["source"] == "human"}
        for r in rows:
            if r["source"] not in ("human", "ai_opus_std", "ai_opus_casual"):
                continue
            side = "H" if r["source"] == "human" else "M"
            cp, nc = copied_spans(r["text"], [hum.get(r["group_id"], "")]) if side == "M" else ([], 0)
            copied_words[("tweets", "post", "copied")] += nc
            copied_words[("tweets", "post", "words")] += nw(r["text"]) if side == "M" else 0
            copied_words[("tweets", "post", "docs_with_copies")] += nc > 0
            out.write(json.dumps({"corpus": "tweets", "stype": "post", "topic": r["group_id"], "split": "aside", "hape_build": False,
                                  "side": side, "model": r["source"], "family": "human" if side == "H" else "anthropic",
                                  "copied": cp, "text": r["text"]}, ensure_ascii=False) + "\n")
            n[("tweets", side)] += 1
    out.close()
    print(dict(n))
    with open(out_path + ".copies.tsv", "w") as f:
        f.write("corpus\tstype\tmodel_words\tcopied_words\tcopied_share\tmodel_docs_with_copies\n")
        for c, st in sorted({k[:2] for k in copied_words}):
            w, cw = copied_words[(c, st, "words")], copied_words[(c, st, "copied")]
            f.write(f"{c}\t{st}\t{w}\t{cw}\t{cw / max(w, 1):.4f}\t{copied_words[(c, st, 'docs_with_copies')]}\n")


if __name__ == "__main__":
    main()
