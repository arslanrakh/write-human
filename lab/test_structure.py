"""Check that the lab and the CLI agree on rules: every regex of patterns.json (Python re against JavaScript), and
lab/structure.py against cli/src/structure.ts (blocks, sentences, the detector rules).

Input: built-in texts, plus every .md file under the folders given as arguments (for example a corpus of pairs).
The TypeScript side runs with Node.js 23.6 or newer (env NODE, default "node" on PATH). Offsets are compared in
UTF-16 code units, which is what JavaScript uses. The exit code is 1 on any mismatch.

Usage: .venv/bin/python test_structure.py [folder ...]
"""
import glob
import json
import os
import subprocess
import sys

import structure
import textspec as ts

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
NODE = os.environ.get("NODE", "node")
BUILTIN = [
    "Short text.",
    "# Title\n\nIntro paragraph here. It has two sentences, e.g. this one. Next one!\n\n## Why it matters\n\n"
    "- **Item one:** text here.\n- item two\n\nSecond para with 42 apples. Mr. Smith agreed.\n\n"
    "Final para says nothing new. Smith agreed.\n",
    "The fix isn't a new tool. It's a habit.\n\nYou don't need a framework. Nobody reads the logs, not even ops.\n\n"
    "A few things to check:\n\n1. The cache\n2. The queue\n\nWhat matters is the order. That's the whole trick.\n",
    "**Short answer:** you can. **Long answer:** it depends.\n\nThe result: a faster build.\n\nWhy this works\n\n"
    "Because the index fits in memory, and the cache stays warm.\n",
    "Code `x = 1` and ```\nblock: here\n```\nthen text \u2014 with an em dash \u2013 and an en dash.\n\n"
    "| a | b |\n|---|---|\n| 1 | 2 |\n\n> Quoted. Another sentence.\n\nEmoji \U0001F600 here. Done.\r\nNext line.\r\n",
    "1. First step. Then more.\n   continued line\n2) Second\n\nNone of this is new. Nothing is.\n\n"
    "    indented code\n\nNo. 5 is fine. Dr. Who came at 3.5 p.m. on Monday. It's late.\n",
    "Run `cd .. && make` in the root. It builds everything.\n\nPrint with `console.log('Done. Bye')` at the end. "
    "Then `exit`. Open `config.yaml` next.\n\n- Call `a.b(). Then` once. Done.\n",
    "Intro line for the answer here.\n\n**Speed.** The index fits in memory.\n\n**Important:** back up first.\n\n"
    "**Note**: the cache starts cold.\n\n**Note** : spaced.\n\n  **Indented:** two spaces.\n\n**Heading only:**\n\n"
    "Body text.\n\n- **Item:** a list item.\n\n**Bold opener** goes on.\n\n**v2:** short.\n\n**Why?** Because.\n",
    "In the week a mother was told we had no baby food, we found a pallet of 96 jars of it, 3 days past its date. "
    "I close the tab after two sentences, the rage quit of a reader who sees a text written for no one.\n\n"
    "One of its 4 disks had been dead since 2021, its light amber for three years while we made coffee next to it. "
    "1.3 TB is used, growing by about 60 GB a month.\n\n- **Check it.** We keep the copy on a server,\n"
    "  the “old” box in the hall. Then we bought apples, pears, the big melons.\n\n"
    "If the copy fails, the job stops at the first error. Joss Whitcombe, the editor, said yes within a day. "
    "She lives in Leeds, England. Now later the value doubles, 67 becomes 134 - an error of 1.\n",
    "The week a mother was told we had no baby food, we found a pallet of 96 jars of it – three days past its "
    "date. We found 96 jars; all 3 days past their date. We found 96 jars of it. Three days past its date. The archive "
    "grows, about 40 a month. We keep a copy, every file with a checksum. The paper printed little news that year, "
    "mostly sports results and small ads. The whole guide is one page, [the skill file](skills/x.md).\n\n"
    "The account opened on January 28, 2017 caught the eye of the bank. The higher the price, the greater the risk. "
    "Whatever the reason, the job stops at the first error. We tried three tools, all of which failed. We waited. "
    "Three people came to the party. She knows her wine, one sip at a time.\n",
    "Today I'm releasing Larder 1.0, a small open-source app that shows a food bank every morning which food goes out "
    "of date first. In March 2025 that cost us 140 kg, mostly tins pushed to the back. I'm Ilse Brandt, one of 2 "
    "developers at the Gazette, the daily paper of a town of 60,000 people. They were names and figures in court "
    "reports, exactly the parts people ask us for. 4,500 are still missing, mostly sports results and small ads, and "
    "somebody's first job was in one of those small ads. There are no accounts, just a PIN of 4 digits per shift. It "
    "was the cupboard again, only newer: we had assumed a backup worked.\n\n"
    "writehuman, a free CLI with an agent skill, shows what reads as machine-written. Small statistical models in "
    "the CLI, built from billions of words, mark what LLMs write. I've spent my Saturdays at the food bank, sorting "
    "donations and packing bags. Therefore, allowing a smooth start will help. Its price is listening, choosing "
    "where I put my focus, and allowing it to respond. We checked every day, including Sundays and holidays. The "
    "results vary a lot, according to the paper. We decided to wait, given the cost of a new disk.\n\n"
    "Built from billions of words, the models mark what LLMs write. We met on Monday, 5 May 2025. Thank you for "
    "coming, my friend. I like many things in life, cooking is my passion. Ballot measures bundle changes under a "
    "single, appealing title. It is the woman next door, the girl in the classroom, the stranger on the bus. The "
    "calcium in your bones, the iron in your blood: all of it was forged in a star. The trio were developed at a "
    "slow pace, graduated to the NHL, and have since been rewarded. I left at noon, the dog ran away.\n",
    "We start on January 1, the beginning of the tax year, or any other date you choose. Most of the work is finding "
    "an idea, drafting it and editing it. My children and their friends, all come out to play. The ones with a coach "
    "doubled their savings, the ones without stayed at less than half of the target. There is no single recipe for "
    "it, seeing what works is part of the fun. Using the proxy pattern, each class stands for another object. I never "
    "know which is better, saving time or saving space. We found, 3 days past its date, a pallet of 96 jars of it. "
    "The tournament returns and every ship, every mod, will have to be built.\n\n"
    "Small statistical models in the CLI, built from billions of words people wrote before ChatGPT and from the text "
    "of many LLMs, mark each word. Since 2019 I've spent my Saturdays at the Riverside Food Bank, sorting donations "
    "and packing bags. The fix was a DNS record, an entry that tells computers where to find each other, and every "
    "computer uses it. The paper kept those years on microfilm, 104 reels for those two years, and nobody had scanned "
    "them. Thomas' sister had died on June 4, a few months before her birthday. We could train 10 models, each using "
    "images of a single digit. The seller wrote back, telling me that cake prices are different.\n",
]

JS = """
import { readFileSync } from 'node:fs';
import { compilePattern, mask } from %(text)s;
import { blocks, sentences, DETECTORS, hungSpans } from %(structure)s;
const input = JSON.parse(readFileSync(0, 'utf8'));
const rules = input.patterns.map((p) => p.regex === undefined ? null : compilePattern(p.regex, p.case === "sensitive"));
const out = input.texts.map((t) => {
  const masked = mask(t);
  const bl = blocks(t);
  return {
    blocks: bl.map((b) => [b.kind, b.start, b.end, b.body]),
    sentences: bl.map((b) => sentences(t, b)),
    rules: input.patterns.map((p, i) => p.regex === undefined
      ? DETECTORS[p.detector](t)
      : [...(p.policy ? t : masked).matchAll(rules[i])].filter((m) => m[0].length > 0).map((m) => [m.index, m.index + m[0].length])),
    hung: hungSpans(t, true),
  };
});
console.log(JSON.stringify(out));
"""


def utf16(text):
    """Code point offset -> UTF-16 offset."""
    table = [0]
    for ch in text:
        table.append(table[-1] + (2 if ord(ch) > 0xFFFF else 1))
    return table


def python_side(text, patterns, compiled):
    u = utf16(text)
    masked = ts.mask(text)
    bl = structure.blocks(text)
    rules = []
    for p, rx in zip(patterns, compiled):
        if rx is None:
            spans = structure.DETECTORS[p["detector"]](text)
        else:
            spans = [(m.start(), m.end()) for m in rx.finditer(text if p.get("policy") else masked) if m.end() > m.start()]
        rules.append([[u[a], u[b]] for a, b in spans])
    return {
        "blocks": [[b["kind"], u[b["start"]], u[b["end"]], u[b["body"]]] for b in bl],
        "sentences": [[[u[a], u[b]] for a, b in structure.sentences(text, b)] for b in bl],
        "rules": rules,
        # Every phrase hung on after a noun, with its kind, the prepositional ones included.
        "hung": [[u[a], u[b], k] for a, b, k in structure.hung_spans(text, True)],
    }


def main():
    patterns = json.load(open(f"{HERE}/patterns.json", encoding="utf-8"))["patterns"]
    compiled = [None if "regex" not in p else ts.compile_pattern(p["regex"], p.get("case") == "sensitive") for p in patterns]
    files = sorted(f for d in sys.argv[1:] for f in glob.glob(f"{d}/**/*.md", recursive=True))
    texts = BUILTIN + [open(f, encoding="utf-8").read() for f in files]
    labels = [f"builtin-{i}" for i in range(len(BUILTIN))] + files
    js = JS % {"text": json.dumps(f"{ROOT}/cli/src/text.ts"), "structure": json.dumps(f"{ROOT}/cli/src/structure.ts")}
    payload = json.dumps({"patterns": patterns, "texts": texts}, ensure_ascii=False)
    r = subprocess.run([NODE, "--input-type=module", "-e", js], input=payload, capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"node failed: {r.stderr}")
    ts_out = json.loads(r.stdout)
    bad = 0
    for label, text, js_side in zip(labels, texts, ts_out):
        py = python_side(text, patterns, compiled)
        for part in ("blocks", "sentences", "hung"):
            if py[part] != js_side[part]:
                bad += 1
                print("MISMATCH", part, label)
        for p, a, b in zip(patterns, py["rules"], js_side["rules"]):
            if [list(x) for x in a] != [list(x) for x in b]:
                bad += 1
                print("MISMATCH", p["id"], label, a[:3], b[:3])
    hits = sum(len(x) for t in ts_out for x in t["rules"])
    print(f"texts {len(texts)}, rules {len(patterns)}, matches {hits}, mismatches {bad}")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
