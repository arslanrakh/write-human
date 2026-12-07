// Example sentences for chosen entries, as the CLI would mark them.
//
// node examples.ts <repo> <pack dir> <docs.jsonl> <work dir> <workers>
//
// Reads <work>/example_keys.tsv (key id, side M or H), scans documents of that side in the estimate split and
// writes <work>/examples.tsv: key id, side, model, sentence with the match in [[ ]]. Two examples per key, from
// different model families (or corpora) where possible. Runs its workers itself (child processes).
import { closeSync, openSync, readFileSync, writeSync } from "node:fs";
import { spawnSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const [repo, packDir, docsPath, workDir, nwArg, wArg] = process.argv.slice(2);
const NW = Number(nwArg);

if (wArg === undefined) {
  // parent: start the workers, then merge
  const self = fileURLToPath(import.meta.url);
  await Promise.all(Array.from({ length: NW }, (_, w) => new Promise<void>((res, rej) => {
    const p = spawn(process.execPath, ["--max-old-space-size=6144", self, repo!, packDir!, docsPath!, workDir!, String(NW), String(w)], { stdio: "inherit" });
    p.on("exit", (c) => (c === 0 ? res() : rej(new Error(`worker ${w} exited ${c}`))));
  })));
  const all = new Map<string, { fam: string; corpus: string; doc: number; model: string; s: string }[]>();
  for (let w = 0; w < NW; w++) {
    for (const line of readFileSync(`${workDir}/examples.${w}.part`, "utf8").split("\n")) {
      if (!line) continue;
      const [k, side, doc, fam, corpus, model, s] = line.split("\t");
      const key = `${k}\t${side}`;
      const xs = all.get(key) ?? [];
      xs.push({ fam: fam!, corpus: corpus!, doc: Number(doc), model: model!, s: s! });
      all.set(key, xs);
    }
  }
  const out: string[] = [];
  for (const [key, xs] of all) {
    xs.sort((a, b) => a.doc - b.doc);
    const first = xs[0]!;
    const second = xs.find((x) => x.fam !== first.fam && x.corpus !== first.corpus) ?? xs.find((x) => x.fam !== first.fam) ?? xs.find((x) => x.doc !== first.doc);
    for (const x of second ? [first, second] : [first]) out.push(`${key}\t${x.model}\t${x.s}`);
  }
  const fd = openSync(`${workDir}/examples.tsv`, "w");
  writeSync(fd, out.join("\n") + "\n");
  closeSync(fd);
  spawnSync("rm", ["-f", ...Array.from({ length: NW }, (_, w) => `${workDir}/examples.${w}.part`)]);
  process.exit(0);
}

const W = Number(wArg);
const { mask, segments, skeletonSentences, key, compilePattern, lemmaOf: textLemmaOf } = await import(`${repo}/cli/src/text.ts`);
const pack = JSON.parse(readFileSync(`${packDir}/en.json`, "utf8"));
const patterns = JSON.parse(readFileSync(`${repo}/lab/patterns.json`, "utf8")).patterns;
type U = { id: number; n: number; perM_H: number; ratio: number; lb: number };
const units = new Map<string, U>();
const tpl = new Map<string, number>();
let id = 0;
for (const [k, v] of Object.entries(pack.units) as [string, Omit<U, "id">][]) units.set(k, { id: id++, ...v });
for (const k of Object.keys(pack.templates)) tpl.set(k, id++);
const regex = new Map<number, RegExp>();
for (const p of patterns) {
  if (p.policy || p.baseline === "pairs" || (!p.langs.includes("*") && !p.langs.includes("en"))) continue;
  regex.set(id++, compilePattern(p.regex));
}
const forms = new Map<string, string>(Object.entries(pack.forms));
const func = new Set<string>(pack.func);
pack.units = pack.templates = pack.forms = null;

const want = { M: new Set<number>(), H: new Set<number>() };
for (const line of readFileSync(`${workDir}/example_keys.tsv`, "utf8").split("\n")) {
  if (!line) continue;
  const [k, side] = line.split("\t");
  want[side as "M" | "H"].add(Number(k));
}
const got = new Map<string, number>();
const MAX = 4;
const out: string[] = [];

const UPPER = /\p{Uppercase}/u, LOWER_OR_TITLE = /[\p{Lowercase}\p{Lt}]/u, ONE_CHAR = /^.$/su, CAPITALIZED = /^\p{Uppercase}/u;
const isUpper = (s: string) => UPPER.test(s) && !LOWER_OR_TITLE.test(s);
const isName = (s: string, j: number) => (s.length > 1 && !ONE_CHAR.test(s) && isUpper(s)) || (j > 0 && CAPITALIZED.test(s));
// the CLI's lemma rule (see collect.ts)
const lemmaOf = (s: string) => (textLemmaOf ? textLemmaOf(key(s), forms) : forms.get(key(s)) ?? key(s));

function sentence(t: string, start: number, end: number): string {
  let a = start;
  while (a > 0 && !(/[.!?\n]/.test(t[a - 1]!) && (a - 1 === 0 || /\s|[A-Z"“]/.test(t[a] ?? " ")))) a--;
  let b = end;
  while (b < t.length && !/[.!?\n]/.test(t[b]!)) b++;
  if (b < t.length) b++;
  if (start - a > 200) a = start - 200;
  if (b - end > 200) b = end + 200;
  return (t.slice(a, start) + "[[" + t.slice(start, end) + "]]" + t.slice(end, b)).replace(/\s+/g, " ").trim();
}

let idx = -1;
for (const line of readFileSync(docsPath, "utf8").split("\n")) {
  if (!line) continue;
  idx++;
  if (idx % NW !== W) continue;
  const d = JSON.parse(line);
  if (d.split !== "est") continue;
  const ws = want[d.side as "M" | "H"];
  const spans: [number, number, number][] = [];
  const masked = mask(d.text);
  const segs = segments(masked) as { start: number; end: number; surface: string }[][];
  const words = segs.reduce((n, s) => n + s.length, 0);
  const found = new Map<string, { unit: U; sp: [number, number][] }>();
  for (const seg of segs) {
    const lem = seg.map((w, j) => (isName(w.surface, j) ? "\u0000" : lemmaOf(w.surface)));
    const taken: { i: number; n: number }[] = [];
    for (let n = 4; n >= 1; n--) {
      for (let i = 0; i + n <= seg.length; i++) {
        const u = lem.slice(i, i + n).join(" ");
        const unit = units.get(u);
        if (!unit || taken.some((h) => h.i <= i && i + n <= h.i + h.n)) continue;
        taken.push({ i, n });
        const o = found.get(u) ?? { unit, sp: [] };
        o.sp.push([seg[i]!.start, seg[i + n - 1]!.end]);
        found.set(u, o);
      }
    }
  }
  for (const { unit, sp } of found.values()) {
    if (!ws.has(unit.id)) continue;
    if (unit.n === 1 && sp.length >= 3 && (sp.length / Math.max(words, 1)) * 1000 >= 6) continue;
    const frequent = unit.perM_H >= 300 && unit.ratio < 8;
    if (frequent && (sp.length < 2 || sp.length < (3 * words * unit.perM_H) / 1e6 + 1)) continue;
    for (const [a, b] of sp) spans.push([unit.id, a, b]);
  }
  for (const sent of skeletonSentences(masked, func, undefined) as { sym: string; start: number; end: number }[][]) {
    const syms = sent.map((s) => s.sym);
    for (let n = 6; n >= 3; n--) {
      for (let i = 0; i + n <= syms.length; i++) {
        const k = tpl.get(syms.slice(i, i + n).join(" "));
        if (k !== undefined && ws.has(k)) spans.push([k, sent[i]!.start, sent[i + n - 1]!.end]);
      }
    }
  }
  for (const [k, rx] of regex) {
    if (!ws.has(k)) continue;
    for (const m of masked.matchAll(rx)) if (m[0].length) spans.push([k, m.index, m.index + m[0].length]);
  }
  const done = new Set<number>();
  const copied: [number, number][] = d.copied ?? [];
  for (const [k, a, b] of spans) {
    if (copied.some(([x, y]) => a < y && b > x)) continue;
    const g = `${k}\t${d.side}`;
    if (done.has(k) || (got.get(g) ?? 0) >= MAX) continue;
    done.add(k);
    got.set(g, (got.get(g) ?? 0) + 1);
    out.push(`${k}\t${d.side}\t${idx}\t${d.family}\t${d.corpus}\t${d.model}\t${sentence(d.text, a, b).replaceAll("\t", " ")}`);
  }
}
const fd = openSync(`${workDir}/examples.${W}.part`, "w");
writeSync(fd, out.join("\n") + "\n");
closeSync(fd);
