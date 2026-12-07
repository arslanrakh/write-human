// Error and warning findings per document under a levels file, as the CLI would make them, optionally with the
// new units of stage 1c added to the pack.
//
// node newcount.ts <repo> <pack dir> <docs.jsonl> <levels_en.tsv> <out.tsv> <workers> [<new_units.tsv>]
//
// Lexical: longest match over the pack's units, plus the passing new units when given (a new unit takes part in the
// longest match at every level, so it can shield a shorter pack entry, as a pack entry would); the CLI's topic-word
// and frequent-unit filters apply (a new unit's human rate is its rate in the pooled pre-2022 human text). Regex
// rules at their level, on masked text. Skeletons are silent in the levels file. Words and occurrences inside a
// document's copied ranges are not counted; Markdown rules are not counted where nomarkup is set.
// Output: doc, words, error, warning.
import { closeSync, openSync, readFileSync, writeSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const [repo, packDir, docsPath, levelsPath, outPath, nwArg, newPath, wArg] = process.argv.slice(2);
const NW = Number(nwArg);
const NEW = newPath && newPath !== "-" ? newPath : "";

if (wArg === undefined) {
  const self = fileURLToPath(import.meta.url);
  await Promise.all(Array.from({ length: NW }, (_, w) => new Promise<void>((res, rej) => {
    const p = spawn(process.execPath, ["--max-old-space-size=6144", self, repo!, packDir!, docsPath!, levelsPath!, outPath!, String(NW), NEW || "-", String(w)], { stdio: "inherit" });
    p.on("exit", (c) => (c === 0 ? res() : rej(new Error(`worker ${w} exited ${c}`))));
  })));
  const parts = Array.from({ length: NW }, (_, w) => readFileSync(`${outPath}.${w}`, "utf8")).join("");
  const fd = openSync(outPath!, "w");
  writeSync(fd, "doc\twords\terror\twarning\n" + parts);
  closeSync(fd);
  for (let w = 0; w < NW; w++) spawn("rm", ["-f", `${outPath}.${w}`]);
  process.exit(0);
}

const W = Number(wArg);
const { mask, segments, key, compilePattern, lemmaOf: textLemmaOf } = await import(`${repo}/cli/src/text.ts`);
const pack = JSON.parse(readFileSync(`${packDir}/en.json`, "utf8"));
const patterns = JSON.parse(readFileSync(`${repo}/lab/patterns.json`, "utf8")).patterns;
type U = { n: number; perM_H: number; ratio: number; level: string };
const units = new Map<string, U>();
const lev = new Map<string, string>();
for (const line of readFileSync(levelsPath!, "utf8").split("\n").slice(1)) {
  if (!line) continue;
  const [block, k, kind, , level] = line.split("\t");
  // skeletons can share a key with a phrase ("not just about a"); they are silent and not looked up here
  if (block === "pack" && kind !== "skeleton") lev.set(`${kind === "regex" ? "regex" : "lex"}\t${k}`, level!);
}
for (const [k, v] of Object.entries(pack.units) as [string, { n: number; perM_H: number; ratio: number }][]) {
  units.set(k, { n: v.n, perM_H: v.perM_H, ratio: v.ratio, level: lev.get(`lex\t${k}`) ?? "silent" });
}
let added = 0;
if (NEW) {
  const lines = readFileSync(NEW, "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
  const head = lines[0]!.split("\t");
  const col = (r: string[], c: string) => r[head.indexOf(c)]!;
  for (const l of lines.slice(1)) {
    const r = l.split("\t");
    if (col(r, "passes") !== "yes") continue;
    const k = col(r, "key");
    const perM = 1000 * Number(col(r, "human_per_1000"));
    units.set(k, { n: Number(col(r, "n")), perM_H: perM, ratio: Number(col(r, "ratio")), level: col(r, "proposed_level") || "silent" });
    added++;
  }
}
const forms = new Map<string, string>(Object.entries(pack.forms));
pack.units = pack.templates = pack.forms = null;
const rules = patterns
  .filter((p: { policy?: boolean; baseline?: string; langs: string[] }) => !p.policy && p.baseline !== "pairs" && (p.langs.includes("*") || p.langs.includes("en")))
  .map((p: { id: string; regex: string; kind: string }) => ({ rx: compilePattern(p.regex), level: lev.get(`regex\t${p.id}`) ?? "silent", markup: p.kind === "markup" }))
  .filter((r: { level: string }) => r.level !== "silent");

const UPPER = /\p{Uppercase}/u, LOWER_OR_TITLE = /[\p{Lowercase}\p{Lt}]/u, ONE_CHAR = /^.$/su, CAPITALIZED = /^\p{Uppercase}/u;
const isUpper = (s: string) => UPPER.test(s) && !LOWER_OR_TITLE.test(s);
const isName = (s: string, j: number) => (s.length > 1 && !ONE_CHAR.test(s) && isUpper(s)) || (j > 0 && CAPITALIZED.test(s));
// the CLI's lemma rule (see collect.ts)
const lemmaOf = (s: string) => (textLemmaOf ? textLemmaOf(key(s), forms) : forms.get(key(s)) ?? key(s));

const out: string[] = [];
let idx = -1;
for (const line of readFileSync(docsPath!, "utf8").split("\n")) {
  if (!line) continue;
  idx++;
  if (idx % NW !== W) continue;
  const d = JSON.parse(line);
  const copied: [number, number][] = d.copied ?? [];
  const ok = (a: number, b: number) => !copied.some(([x, y]) => a < y && b > x);
  const masked = mask(d.text);
  const segs = segments(masked) as { start: number; end: number; surface: string }[][];
  const words = segs.reduce((n, s) => n + s.length, 0);
  let wordsOut = 0;
  for (const seg of segs) for (const w of seg) if (ok(w.start, w.end)) wordsOut++;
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
        const o = found.get(u) ?? { unit, n: 0, nOut: 0 };
        o.n++;
        if (ok(seg[i]!.start, seg[i + n - 1]!.end)) o.nOut++;
        found.set(u, o);
      }
    }
  }
  let err = 0, warn = 0;
  for (const { unit, n, nOut } of found.values()) {
    if (unit.level === "silent" || !nOut) continue;
    if (unit.n === 1 && n >= 3 && (n / Math.max(words, 1)) * 1000 >= 6) continue;
    const frequent = unit.perM_H >= 300 && unit.ratio < 8;
    if (frequent && (n < 2 || n < (3 * words * unit.perM_H) / 1e6 + 1)) continue;
    if (unit.level === "error") err += nOut;
    else warn += nOut;
  }
  for (const r of rules) {
    if (d.nomarkup && r.markup) continue;
    const n = [...masked.matchAll(r.rx)].filter((m) => m[0].length > 0 && ok(m.index, m.index + m[0].length)).length;
    if (r.level === "error") err += n;
    else warn += n;
  }
  out.push(`${idx}\t${wordsOut}\t${err}\t${warn}\n`);
}
if (W === 0) console.error(`new units added: ${added}`);
const fd = openSync(`${outPath}.${W}`, "w");
writeSync(fd, out.join(""));
closeSync(fd);
