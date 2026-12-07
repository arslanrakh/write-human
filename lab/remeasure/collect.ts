// Pass 1: per document and per pack key, how often the key occurs and how often the original CLI reports it.
//
// node collect.ts <repo> <pack dir> <docs.jsonl> <out dir> <worker> <workers> [--verify]
//
// <repo> is the original writehuman checkout; its cli/src/text.ts is used as is, so words, segments, masking and
// sentence skeletons are exactly the CLI's. The detectors of cli/src/engine.ts are replicated here so that every
// pack entry is counted, not only the ones the CLI would show at its current level:
//   lexical  raw = occurrences in the CLI's longest-match tokenization (a unit inside a longer matched unit does
//            not count, as in the CLI); cli = after the CLI's per-document filters (topic word, frequent unit)
//   tpl      raw = every occurrence of the skeleton n-gram; cli = after the CLI's overlap resolution
//            (strongest lb first, no overlaps inside a sentence)
//   regex    raw = matches on the masked text; cli = the same when the pack has a ratio of 1.5 or more, else 0
// The em dash policy rule and rare pairs are left out. Words and occurrences inside the "copied" ranges of a
// document (stage 1b, see prepare.py) are not counted.
// With --verify, documents of the check split also go through the original analyze(), and its findings (minus
// pair.rare and dash.em) are compared key by key with the replicated cli counts; the severity totals of
// analyze() are written for the reproduction check.
import { closeSync, openSync, readFileSync, writeSync } from "node:fs";

const [repo, packDir, docsPath, outDir, wArg, nwArg] = process.argv.slice(2);
const VERIFY = process.argv.includes("--verify");
const W = Number(wArg), NW = Number(nwArg);
process.env.WRITEHUMAN_PACKS = packDir;

const text = await import(`${repo}/cli/src/text.ts`);
const { mask, segments, skeletonSentences, key, compilePattern } = text;
const engine = VERIFY ? await import(`${repo}/cli/src/engine.ts`) : null;
const patternsFile = JSON.parse(readFileSync(`${repo}/lab/patterns.json`, "utf8"));

type U = { id: number; n: number; perM_H: number; ratio: number; lb: number; fams?: number };
type T = { id: number; ratio: number; lb: number; fams?: number };
const pack = JSON.parse(readFileSync(`${packDir}/en.json`, "utf8"));
const units = new Map<string, U>();
const templates = new Map<string, T>();
let nextId = 0;
const keyLines: string[] = [];
for (const [k, v] of Object.entries(pack.units) as [string, Omit<U, "id">][]) {
  units.set(k, { id: nextId++, ...v });
  if (W === 0) keyLines.push(`${v.n === 1 ? "lex.word" : "lex.phrase"}\t${k}`);
}
for (const [k, v] of Object.entries(pack.templates) as [string, Omit<T, "id">][]) {
  templates.set(k, { id: nextId++, ...v });
  if (W === 0) keyLines.push(`tpl\t${k}`);
}
const forms = new Map<string, string>(Object.entries(pack.forms));
const func = new Set<string>(pack.func);
type R = { id: number; rule: string; rx: RegExp; fires: boolean; markup: boolean };
const rules: R[] = [];
for (const p of patternsFile.patterns) {
  // Rules with the baseline "pairs" (moves of current models) are measured by lab/rules_on_pairs.py instead.
  if (p.policy || p.baseline === "pairs" || (!p.langs.includes("*") && !p.langs.includes("en"))) continue;
  const st = pack.patterns[p.id];
  rules.push({ id: nextId++, rule: p.id, rx: compilePattern(p.regex), fires: !!st && st.ratio >= 1.5, markup: p.kind === "markup" });
  if (W === 0) keyLines.push(`regex\t${p.id}`);
}
pack.units = pack.templates = pack.forms = null;
if (W === 0) {
  const fd = openSync(`${outDir}/keys.tsv`, "w");
  writeSync(fd, "id\trule\tkey\n" + keyLines.map((l, i) => `${i}\t${l}`).join("\n") + "\n");
  closeSync(fd);
}

// Same name rule as the engine.
const UPPER = /\p{Uppercase}/u, LOWER_OR_TITLE = /[\p{Lowercase}\p{Lt}]/u, ONE_CHAR = /^.$/su, CAPITALIZED = /^\p{Uppercase}/u;
const isUpper = (s: string) => UPPER.test(s) && !LOWER_OR_TITLE.test(s);
const isName = (s: string, j: number) => (s.length > 1 && !ONE_CHAR.test(s) && isUpper(s)) || (j > 0 && CAPITALIZED.test(s));
// The CLI's lemma rule (text.ts lemmaOf: a word with an apostrophe stays itself); a checkout older than that rule
// has no lemmaOf and takes the form table as it is.
const lemmaOf = (s: string) => {
  const k = key(s);
  return text.lemmaOf ? text.lemmaOf(k, forms) : forms.get(k) ?? k;
};

// records: doc, key, raw, cli
const BUF = 1 << 20;
let buf = new Int32Array(BUF * 4), nb = 0;
const recFd = openSync(`${outDir}/rec.${W}.bin`, "w");
const flush = () => {
  if (nb) writeSync(recFd, new Uint8Array(buf.buffer, 0, nb * 16));
  nb = 0;
};
const put = (doc: number, k: number, raw: number, cli: number) => {
  if (nb === BUF) flush();
  const o = nb * 4;
  buf[o] = doc; buf[o + 1] = k; buf[o + 2] = raw; buf[o + 3] = cli;
  nb++;
};
const docLines: string[] = ["doc\twords\tsentences\twords_all"];
const verLines: string[] = ["doc\terror\twarning\tinfo\tmismatch_keys\tmismatch_occ\tanalyze_words"];
let mismatchShown = 0;

// copied: [start, end) ranges (UTF-16 offsets) of a model text that repeat the human text of its topic; an
// occurrence that overlaps one is not counted, and neither are the words inside. The CLI's per-document decisions
// (topic word, frequent unit, overlap resolution of skeletons) are still made on the whole text, as the CLI would.
// nomarkup: Markdown rules are not counted (human articles of the Claude corpus have no markup at all).
function collect(idx: number, t: string, copied: [number, number][] = [], nomarkup = false, record = true): Map<number, [number, number]> {
  const out = (a: number, b: number) => !copied.some(([x, y]) => a < y && b > x);
  const masked = mask(t);
  const segs = segments(masked) as { start: number; end: number; surface: string }[][];
  const words = segs.reduce((n: number, s: unknown[]) => n + s.length, 0);
  let wordsOut = words;
  if (copied.length) for (const seg of segs) for (const w of seg) if (!out(w.start, w.end)) wordsOut--;
  const got = new Map<number, [number, number]>();
  // lexical
  const found = new Map<string, { unit: U; n: number; nOut: number }>();
  for (const seg of segs) {
    const lem = seg.map((w, j) => (isName(w.surface, j) ? "\u0000" : lemmaOf(w.surface)));
    const taken: { i: number; n: number }[] = [];
    for (let n = 4; n >= 1; n--) {
      for (let i = 0; i + n <= seg.length; i++) {
        const u = lem.slice(i, i + n).join(" ");
        const unit = units.get(u);
        if (!unit || taken.some((h) => h.i <= i && i + n <= h.i + h.n)) continue;
        taken.push({ i, n });
        const occ = found.get(u) ?? { unit, n: 0, nOut: 0 };
        occ.n++;
        if (out(seg[i]!.start, seg[i + n - 1]!.end)) occ.nOut++;
        found.set(u, occ);
      }
    }
  }
  for (const { unit, n, nOut } of found.values()) {
    let pass = unit.lb >= 1;
    if (unit.n === 1 && n >= 3 && (n / Math.max(words, 1)) * 1000 >= 6) pass = false;
    const frequent = unit.perM_H >= 300 && unit.ratio < 8;
    const expected = (words * unit.perM_H) / 1e6;
    if (frequent && (n < 2 || n < 3 * expected + 1)) pass = false;
    if (nOut) got.set(unit.id, [nOut, pass ? nOut : 0]);
  }
  // constructions
  const sents = skeletonSentences(masked, func, undefined) as { sym: string; start: number; end: number }[][];
  for (const sent of sents) {
    const syms = sent.map((s) => s.sym);
    const hits: { i: number; n: number; t: T; o: boolean }[] = [];
    for (let n = 6; n >= 3; n--) {
      for (let i = 0; i + n <= syms.length; i++) {
        const tt = templates.get(syms.slice(i, i + n).join(" "));
        if (tt) {
          const o = out(sent[i]!.start, sent[i + n - 1]!.end);
          hits.push({ i, n, t: tt, o });
          if (!o) continue;
          const g = got.get(tt.id);
          if (g) g[0]++;
          else got.set(tt.id, [1, 0]);
        }
      }
    }
    const live = hits.filter((h) => h.t.lb >= 1);
    live.sort((a, b) => b.t.lb - a.t.lb || b.n - a.n);
    const taken: [number, number][] = [];
    for (const h of live) {
      let first = h.i, last = h.i + h.n - 1;
      if (taken.some(([x, y]) => first <= y && last >= x)) continue;
      taken.push([first, last]);
      while (first <= last && (syms[first] === "^" || syms[first] === "$")) first++;
      while (last >= first && (syms[last] === "^" || syms[last] === "$")) last--;
      if (first > last || !h.o) continue;
      got.get(h.t.id)![1]++;
    }
  }
  // regex rules
  for (const r of rules) {
    if (nomarkup && r.markup) continue;
    const n = [...masked.matchAll(r.rx)].filter((m) => m[0].length > 0 && out(m.index, m.index + m[0].length)).length;
    if (n) got.set(r.id, [n, r.fires ? n : 0]);
  }
  if (record) {
    for (const [k, [raw, cli]] of got) put(idx, k, raw, cli);
    docLines.push(`${idx}\t${wordsOut}\t${sents.length}\t${words}`);
  }
  return got;
}

const keyId = (rule: string, unit: string): number | undefined => {
  if (rule === "tpl") return templates.get(unit)?.id;
  if (rule.startsWith("lex.")) return units.get(unit)?.id;
  return rules.find((r) => r.rule === rule)?.id;
};

let idx = -1;
// Split on "\n" only: texts hold U+2028 and other characters that readline would treat as line ends.
for (const line of readFileSync(docsPath, "utf8").split("\n")) {
  if (!line) continue;
  idx++;
  if (idx % NW !== W) continue;
  const d = JSON.parse(line);
  const copied: [number, number][] = d.copied ?? [];
  const got = collect(idx, d.text, copied, !!d.nomarkup);
  if (VERIFY && d.split === "chk") {
    // the CLI sees the whole text: compare it with a full count
    const full = copied.length || d.nomarkup ? collect(idx, d.text, [], false, false) : got;
    const r = engine!.analyze(d.text, "doc", "en");
    const sev: Record<string, number> = { error: 0, warning: 0, info: 0 };
    const byKey = new Map<number, number>();
    let unknown = 0;
    for (const f of r.findings) {
      if (f.rule === "pair.rare" || f.rule === "dash.em") continue;
      sev[f.severity]++;
      const k = keyId(f.rule, String(f.evidence.unit ?? f.rule));
      if (k === undefined) { unknown++; continue; }
      byKey.set(k, (byKey.get(k) ?? 0) + 1);
    }
    let mk = unknown, mo = unknown;
    const keys = new Set([...byKey.keys(), ...[...full].filter(([, v]) => v[1] > 0).map(([k]) => k)]);
    for (const k of keys) {
      const a = byKey.get(k) ?? 0, b = full.get(k)?.[1] ?? 0;
      if (a !== b) {
        mk++; mo += Math.abs(a - b);
        if (mismatchShown++ < 20) console.error(`mismatch doc ${idx} key ${k}: analyze ${a}, replica ${b}`);
      }
    }
    verLines.push(`${idx}\t${sev.error}\t${sev.warning}\t${sev.info}\t${mk}\t${mo}\t${r.words}`);
  }
  if (idx % 5000 < NW) console.error(`worker ${W}: doc ${idx}`);
}
flush();
closeSync(recFd);
const fd = openSync(`${outDir}/docs.${W}.tsv`, "w");
writeSync(fd, docLines.join("\n") + "\n");
closeSync(fd);
if (VERIFY) {
  const fv = openSync(`${outDir}/verify.${W}.tsv`, "w");
  writeSync(fv, verLines.join("\n") + "\n");
  closeSync(fv);
}
