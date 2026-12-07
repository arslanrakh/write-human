// Fact anchors: things a rewrite must keep (numbers, code, URLs, paths, hashes, names).

export type Anchor = { kind: "number" | "code" | "url" | "path" | "hash" | "name"; key: string; text: string };
export type FactDiff = { lost: Anchor[]; added: Anchor[] };

const CODE_FENCE = /(```|~~~)[\s\S]*?(?:\1|$)/g;
const INLINE_CODE = /`[^`\n]+`/g;
// A URL or path never ends with sentence punctuation: "see docs/setup.md." keeps the path, not the period. A path is
// absolute or starts with "~/", "./" or "../", or it is relative with a folder and a file name with an extension
// ("lab/README.md"); "and/or" and "1/2" are not paths.
const URL = /(?:https?:\/\/|www\.)[^\s)>\]]*[^\s)>\].,;:!?'"]/g;
const PATH = new RegExp(
  "(?<![\\p{L}\\p{N}_/])(?:~|\\.{1,2})?\\/(?:[\\p{L}\\p{N}_.\\-]+\\/)*[\\p{L}\\p{N}_.\\-]*[\\p{L}\\p{N}_\\-]" +
    "|(?<![\\p{L}\\p{N}_/.\\-])(?:[\\p{L}\\p{N}_][\\p{L}\\p{N}_.\\-]*\\/)+[\\p{L}\\p{N}_\\-][\\p{L}\\p{N}_.\\-]*\\.\\p{L}[\\p{L}\\p{N}]{0,7}(?![\\p{L}\\p{N}_/\\-])",
  "gu",
);
const HASH = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g;
const NUMBER = /(?<![\p{L}\p{N}_.])\d+(?:[.,]\d+)*(?:\s?%|[a-zA-Z]{1,3}\b)?/gu;

// Markup is not content: list markers, heading hashes and emphasis are blanked before looking for facts.
const LIST_MARK = /^[ \t]*(?:[-*+\u2022]|\d+[.)])[ \t]+/gm;
const HEADING = /^[ \t]*#{1,6}[ \t]+/gm;
const EMPHASIS = /\*\*|__|(?<![\p{L}\p{N}])[*_](?=\S)|(?<=\S)[*_](?![\p{L}\p{N}])/gu;

const NAME_WORD = /\p{L}+(?:['\u2019]\p{L}+)*/gu;
const PRONOUN_I = /^I(?:['\u2019](?:d|ve|m|ll|re|s))?$/;

// Replace matches with spaces, keeping offsets, so later patterns do not see what earlier ones already took.
function blank(text: string, rx: RegExp): string {
  return text.replace(rx, (m) => m.replace(/[^\n]/g, " "));
}

// A word starts a sentence when only spaces, opening quotes and brackets separate it from the text start, from
// sentence punctuation or from the bar that opens a table cell.
function startsSentence(text: string, at: number): boolean {
  let i = at - 1;
  while (i >= 0 && ` \t"'«“([`.includes(text[i]!)) i--;
  return i < 0 || ".!?:;|\n".includes(text[i]!);
}

// Names: ALLCAPS acronyms, CamelCase, and capitalized words that do not start a sentence. Hyphenated words are
// split ("OTP-free" -> "OTP"). Names outside the Latin alphabet are keyed by a 5-letter lower-case prefix, so
// inflected forms of one name still match.
function names(text: string): Anchor[] {
  const out: Anchor[] = [];
  for (const m of text.matchAll(NAME_WORD)) {
    const w = m[0];
    if (PRONOUN_I.test(w)) continue;
    const sentenceStart = startsSentence(text, m.index);
    const allCaps = w.length > 1 && w === w.toUpperCase() && w !== w.toLowerCase();
    const camel = /\p{Ll}\p{Lu}/u.test(w);
    const capitalized = /^\p{Lu}/u.test(w);
    if (allCaps || camel || (capitalized && !sentenceStart)) {
      out.push({ kind: "name", key: /^[A-Za-z]/.test(w) ? w : w.toLowerCase().slice(0, 5), text: w });
    }
  }
  return out;
}

// The key under which diff compares an anchor: the same fact written the same way has the same key.
export const anchorKey = (a: Anchor) => `${a.kind}\u0000${a.key}`;

export function anchors(text: string): Anchor[] {
  const out: Anchor[] = [];
  // Blanking keeps offsets, so the text shown is the original one ("`v*`", not the blanked "`v `").
  const push = (kind: Anchor["kind"], rx: RegExp, src: string, norm = (s: string) => s) => {
    for (const m of src.matchAll(rx)) out.push({ kind, key: norm(m[0]), text: text.slice(m.index, m.index + m[0].length) });
  };
  push("code", CODE_FENCE, text, (s) => s.replace(/\s+/g, " ").trim());
  let rest = blank(text, CODE_FENCE);
  // Inline code is taken before emphasis is blanked, so that "`SELECT *`" keeps its star.
  rest = blank(blank(rest, LIST_MARK), HEADING);
  push("code", INLINE_CODE, rest);
  rest = blank(blank(rest, INLINE_CODE), EMPHASIS);
  push("url", URL, rest, (s) => s.replace(/[.,;:]+$/, ""));
  rest = blank(rest, URL);
  push("path", PATH, rest);
  rest = blank(rest, PATH);
  push("hash", HASH, rest);
  rest = blank(rest, HASH);
  push("number", NUMBER, rest, (s) => s.replace(/\s/g, "").replace(",", ".").toLowerCase());
  out.push(...names(blank(rest, NUMBER)));
  return out;
}

// True when the text holds s as a whole token: not inside a longer word or number.
export function hasToken(text: string, s: string): boolean {
  const esc = s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])`, "u").test(text);
}

// Presence, not multiplicity: a fact mentioned twice in the original and kept once is not lost. A name is only
// recognised away from the start of a sentence, so a name that moved to the start of one is still there.
export function factDiff(original: string, rewrite: string): FactDiff {
  const keyed = (xs: Anchor[]) => new Map(xs.map((a) => [anchorKey(a), a]));
  const a = keyed(anchors(original));
  const b = keyed(anchors(rewrite));
  const missing = (x: Anchor, other: Map<string, Anchor>, otherText: string) =>
    !other.has(anchorKey(x)) && !(x.kind === "name" && hasToken(otherText, x.text));
  return {
    lost: [...a.values()].filter((x) => missing(x, b, rewrite)),
    added: [...b.values()].filter((x) => missing(x, a, original)),
  };
}
