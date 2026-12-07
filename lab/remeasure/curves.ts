// Pass 2: sentence skeleton findings on the check split under a new ranking.
//
// node curves.ts <repo> <pack dir> <docs.jsonl> <work dir> <worker> <workers> <ranking> [<ranking> ...]
//
// The CLI resolves overlapping skeleton hits inside a sentence strongest first. For a ranking (a file
// <work>/rank_<name>.txt of key ids, best first) a hit is kept when no better-ranked overlapping hit was kept.
// Whether a hit is kept depends only on better-ranked hits, so one greedy pass gives the kept hits for every cut
// of the ranking at once: the count at cut K is the number of kept hits of keys ranked above K.
// Output: <work>/curves/<name>.<worker>.tsv with key id and kept hits on human and model text of LLMTrace, of the
// HAP-E openings the original pack build used, of the HAP-E openings it never saw and of the Claude corpus
// (8 columns). Hits overlapping a document's "copied" ranges are resolved but not counted.
import { closeSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";

const [repo, packDir, docsPath, workDir, wArg, nwArg, ...names] = process.argv.slice(2);
const W = Number(wArg), NW = Number(nwArg);
const { mask, skeletonSentences } = await import(`${repo}/cli/src/text.ts`);
const pack = JSON.parse(readFileSync(`${packDir}/en.json`, "utf8"));
const nUnits = Object.keys(pack.units).length;
const tplId = new Map<string, number>();
let i = nUnits;
for (const k of Object.keys(pack.templates)) tplId.set(k, i++);
const func = new Set<string>(pack.func);
pack.units = pack.templates = pack.forms = null;

const ranks = names.map((name) => {
  const r = new Map<number, number>();
  readFileSync(`${workDir}/rank_${name}.txt`, "utf8").split("\n").forEach((l, j) => {
    if (l) r.set(Number(l), j);
  });
  return r;
});
const kept = names.map(() => new Map<number, number[]>());

let idx = -1;
for (const line of readFileSync(docsPath, "utf8").split("\n")) {
  if (!line) continue;
  idx++;
  if (idx % NW !== W) continue;
  const d = JSON.parse(line);
  if (d.split !== "chk") continue;
  const side = (d.corpus === "hape" ? (d.hape_build ? 2 : 4) : d.corpus === "claude" ? 6 : 0) + (d.side === "M" ? 1 : 0);
  const copied: [number, number][] = d.copied ?? [];
  const out = (a: number, b: number) => !copied.some(([x, y]) => a < y && b > x);
  for (const sent of skeletonSentences(mask(d.text), func, undefined) as { sym: string; start: number; end: number }[][]) {
    const syms = sent.map((s) => s.sym);
    const hits: { i: number; n: number; id: number; o: boolean }[] = [];
    for (let n = 6; n >= 3; n--) {
      for (let i = 0; i + n <= syms.length; i++) {
        const id = tplId.get(syms.slice(i, i + n).join(" "));
        if (id !== undefined) hits.push({ i, n, id, o: out(sent[i]!.start, sent[i + n - 1]!.end) });
      }
    }
    ranks.forEach((rank, r) => {
      const hs = hits.filter((h) => rank.has(h.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
      const taken: [number, number][] = [];
      for (const h of hs) {
        const first = h.i, last = h.i + h.n - 1;
        if (taken.some(([x, y]) => first <= y && last >= x)) continue;
        taken.push([first, last]);
        if (!h.o) continue;
        const k = kept[r]!.get(h.id) ?? [0, 0, 0, 0, 0, 0, 0, 0];
        k[side]++;
        kept[r]!.set(h.id, k);
      }
    });
  }
}
mkdirSync(`${workDir}/curves`, { recursive: true });
names.forEach((name, r) => {
  const fd = openSync(`${workDir}/curves/${name}.${W}.tsv`, "w");
  writeSync(fd, [...kept[r]!].map(([k, c]) => `${k}\t${c.join("\t")}`).join("\n") + "\n");
  closeSync(fd);
});
