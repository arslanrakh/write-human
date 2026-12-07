"""Check that lab/textspec.py and cli/src/text.ts agree on what both use without the corpora that
test_fastcount.py needs: masking, words and segments, lookup keys, the lemma of a word under a form table (a word
with an apostrophe stays itself) and the language a text is checked in, for whole texts and for their first few
letters (the rule for texts under 20 letters).

Input: built-in texts, plus every .md file under the folders given as arguments (for example a corpus of pairs).
The form table is a built-in one plus the "forms" of ../packs/en.json when that file exists. The TypeScript side
runs with Node.js 23.6 or newer (env NODE, default "node" on PATH). Offsets are compared in UTF-16 code units.
The exit code is 1 on any mismatch.

Usage: .venv/bin/python test_textspec.py [folder ...]
"""
import glob
import json
import os
import re
import subprocess
import sys

import textspec as ts

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
NODE = os.environ.get("NODE", "node")
BUILTIN = [
    "You don't need a framework. It's earned, and it’s refreshed daily. I can't help but notice.",
    "The model's output and the users' choice. We're here; they'll see. O'Brien's book.",
    "Run `cd .. && make` at https://example.com/a?b=1 or ./cli/src/x.ts\n```\ncode. here\n```\nend",
    "Привет, мир",
    "ок ok",
    "Это всё fine",
    "Обзор сборки: the build takes ten minutes now",
    "Да: the build takes ten minutes or more",
    "Функция считает значение.\n\n```\nconst value = compute(input, options);\n```\n",
    "1234 5678",
    "area m² large house, good time¹ here, ½ done",
]
FORMS = {"don't": "do", "it's": "its", "can't": "cannot", "models": "model", "model's": "model", "earned": "earn",
         "o'brien's": ts.NAME_LEMMA, "refreshed": "refresh"}
LETTER = re.compile(r"[a-zA-Zа-яёА-ЯЁ]")
PREFIX_LETTERS = (1, 2, 3, 5, 8, 12, 16, 19, 20, 21, 25, 40)

JS = """
import { readFileSync } from 'node:fs';
import { key, langOf, lemmaOf, mask, segments } from %(text)s;
const input = JSON.parse(readFileSync(0, 'utf8'));
const forms = new Map(Object.entries(input.forms));
const out = input.texts.map((t) => {
  const masked = mask(t);
  const segs = segments(masked).map((s) => s.map((w) => [w.start, w.end, w.surface]));
  const keys = segs.flat().map((w) => key(w[2]));
  return { masked, segs, keys, lemmas: keys.map((k) => lemmaOf(k, forms)), lang: langOf(masked) };
});
console.log(JSON.stringify({ texts: out, prefixes: input.prefixes.map((p) => langOf(p)) }));
"""


def utf16(text):
    """Code point offset -> UTF-16 offset."""
    table = [0]
    for ch in text:
        table.append(table[-1] + (2 if ord(ch) > 0xFFFF else 1))
    return table


def python_side(text, forms):
    u = utf16(text)
    masked = ts.mask(text)
    segs = [[[u[a], u[b], w] for a, b, w in seg] for seg in ts.segments(masked)]
    keys = [ts.key(w[2]) for seg in segs for w in seg]
    # Both sides keep offsets in their own units: a masked character outside the Basic Multilingual Plane is one
    # "|" here and two (one per UTF-16 code unit) in JavaScript.
    masked16 = "".join(m * 2 if m == "|" and ord(c) > 0xFFFF else m for c, m in zip(text, masked))
    return {"masked": masked16, "segs": segs, "keys": keys, "lemmas": [ts.lemma_of(k, forms) for k in keys],
            "lang": ts.lang_of(masked)}


def prefixes(text):
    """The masked text cut after its n-th Latin or Cyrillic letter, for each n of PREFIX_LETTERS it reaches."""
    masked = ts.mask(text)
    ends = [m.end() for m in LETTER.finditer(masked)]
    return [masked[:ends[n - 1]] for n in PREFIX_LETTERS if n <= len(ends)]


def main():
    forms = dict(FORMS)
    pack = f"{ROOT}/packs/en.json"
    if os.path.exists(pack):
        forms.update(json.load(open(pack, encoding="utf-8"))["forms"])
    files = sorted(f for d in sys.argv[1:] for f in glob.glob(f"{d}/**/*.md", recursive=True))
    texts = BUILTIN + [open(f, encoding="utf-8").read() for f in files]
    labels = [f"builtin-{i}" for i in range(len(BUILTIN))] + files
    pre = [(label, p) for label, t in zip(labels, texts) for p in prefixes(t)]
    js = JS % {"text": json.dumps(f"{ROOT}/cli/src/text.ts")}
    payload = json.dumps({"texts": texts, "forms": forms, "prefixes": [p for _, p in pre]}, ensure_ascii=False)
    r = subprocess.run([NODE, "--input-type=module", "-e", js], input=payload, capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"node failed: {r.stderr}")
    out = json.loads(r.stdout)
    bad = 0
    for label, text, js_side in zip(labels, texts, out["texts"]):
        py = python_side(text, forms)
        for part in ("masked", "segs", "keys", "lemmas", "lang"):
            if py[part] != js_side[part]:
                bad += 1
                print("MISMATCH", part, label, str(py[part])[:80], str(js_side[part])[:80])
    for (label, p), lang in zip(pre, out["prefixes"]):
        if ts.lang_of(p) != lang:
            bad += 1
            print("MISMATCH lang of the first letters", label, repr(p[-40:]), ts.lang_of(p), lang)
    words = sum(len(t["keys"]) for t in out["texts"])
    print(f"texts {len(texts)}, words {words}, prefixes {len(pre)}, forms {len(forms)}, mismatches {bad}")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
