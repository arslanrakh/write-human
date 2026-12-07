// Paragraphs, sentences and the rules that need them. Every rule here must match lab/structure.py: the lab measures
// the closing rule with the Python side, and lab/test_structure.py checks that both sides agree.
import { INLINE_CODE_RE, mask, WORD_RE } from "./text.ts";

export type BlockKind = "para" | "heading" | "item" | "quote" | "table" | "code";
// start..end is the block without its final newline; body is where the content starts (after a list or quote marker).
export type Block = { kind: BlockKind; start: number; end: number; body: number };
export type Span = [number, number];

const FENCE_RE = /^[ \t]{0,3}(?:```|~~~)/;
const HEADING_RE = /^[ \t]{0,3}#{1,6}[ \t]+\S/;
const ITEM_RE = /^[ \t]*(?:[-*+\u2022]|[0-9]+[.)])[ \t]+/;
const TABLE_RE = /^[ \t]*\|/;
const QUOTE_RE = /^[ \t]*>/;
const BOLD_LINE_RE = /^[ \t]*\*\*[^*\n]+\*\*:?[ \t]*$/;
const SENT_END_RE = /[.!?]+["')\]\u201d\u2019]*(?=[ \t\r\n]|$)/g;
// The text before a full stop that does not end a sentence: an abbreviation or a single capital (an initial).
const ABBREV_RE = /(?:^|[ \t\r\n(])(?:e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|St|Jr|Sr|cf|Fig|approx|No|al|U\.S|a\.k\.a|[A-Z])\.$/;
const NUMBER_RE = /[0-9]+(?:[.,][0-9]+)*/g;
const PSEUDO_HEADING_END = new Set([".", "!", "?", ":", ";", ",", "\u2026", '"', "'", ")"]);
const NOT_NAMES = new Set(["I'm", "I've", "I'd", "I'll"]);
const UPPER_INITIAL = /^\p{Lu}/u, LOWER = /^\p{Ll}/u, DIGIT = /^\p{Nd}/u;

// Only space, tab, CR and LF count as white space, on both sides: Python and JavaScript disagree about a few rare characters.
const trimStart = (s: string, chars = "[ \\t\\r\\n]") => s.replace(new RegExp(`^${chars}+`), "");
const trimEnd = (s: string, chars = "[ \\t\\r\\n]") => s.replace(new RegExp(`${chars}+$`), "");
const words = (s: string) => s.match(WORD_RE) ?? [];

export function blocks(text: string): Block[] {
  const out: Block[] = [];
  let cur: Block | null = null;
  let fence = false;
  let pos = 0;
  const close = () => {
    if (cur) out.push(cur);
    cur = null;
  };
  for (const line of text.split("\n")) {
    const end = pos + line.length;
    const blank = /^[ \t\r]*$/.test(line);
    const indented = line.startsWith("    ") || line.startsWith("\t");
    const c = cur as Block | null;
    if (fence) {
      c!.end = end;
      if (FENCE_RE.test(line)) {
        fence = false;
        close();
      }
    } else if (FENCE_RE.test(line)) {
      close();
      cur = { kind: "code", start: pos, end, body: pos };
      fence = true;
    } else if (blank) {
      close();
    } else if (c && c.kind === "code" && indented) {
      c.end = end;
    } else if (!c && indented && out.at(-1)?.kind !== "item") {
      cur = { kind: "code", start: pos, end, body: pos };
    } else if (HEADING_RE.test(line)) {
      close();
      out.push({ kind: "heading", start: pos, end, body: pos });
    } else if (ITEM_RE.test(line)) {
      close();
      cur = { kind: "item", start: pos, end, body: pos + ITEM_RE.exec(line)![0].length };
    } else if (TABLE_RE.test(line)) {
      if (c && c.kind === "table") c.end = end;
      else {
        close();
        cur = { kind: "table", start: pos, end, body: pos };
      }
    } else if (QUOTE_RE.test(line)) {
      if (c && c.kind === "quote") c.end = end;
      else {
        close();
        cur = { kind: "quote", start: pos, end, body: pos + line.indexOf(">") + 1 };
      }
    } else if (c && (c.kind === "para" || c.kind === "item" || c.kind === "quote")) {
      c.end = end;
    } else {
      close();
      cur = { kind: "para", start: pos, end, body: pos + line.length - trimStart(line, "[ \\t]").length };
    }
    pos = end + 1;
  }
  close();
  // One short line without closing punctuation, or an all-bold line, heads what follows it.
  for (const b of out.slice(0, -1)) {
    if (b.kind !== "para") continue;
    const seg = trimEnd(text.slice(b.body, b.end));
    if (seg.includes("\n")) continue;
    if (BOLD_LINE_RE.test(seg)) {
      b.kind = "heading";
      continue;
    }
    const n = words(seg.replaceAll("*", " ")).length;
    const first = trimStart(seg, "[*_ \\t]");
    if (n >= 1 && n <= 10 && !PSEUDO_HEADING_END.has(seg.slice(-1)) && first && (UPPER_INITIAL.test(first) || DIGIT.test(first))) {
      b.kind = "heading";
    }
  }
  return out;
}

// [start, end] of the sentences of a paragraph, list item or quote; [] for other blocks. A full stop inside inline
// code (`cd .. && make`, `print('Done. Bye')`) ends no sentence.
export function sentences(text: string, block: Block): Span[] {
  if (block.kind !== "para" && block.kind !== "item" && block.kind !== "quote") return [];
  const a0 = block.body;
  const seg = text.slice(a0, block.end);
  const code = [...seg.matchAll(INLINE_CODE_RE)].map((m): Span => [m.index, m.index + m[0].length]);
  const spans: Span[] = [];
  let s0 = 0;
  for (const m of seg.matchAll(SENT_END_RE)) {
    if (code.some(([a, b]) => a <= m.index && m.index < b)) continue;
    const e = m.index + m[0].length;
    if (m[0] === "." && ABBREV_RE.test(seg.slice(Math.max(s0, m.index - 11), m.index + 1))) continue;
    const rest = trimStart(seg.slice(e));
    if (rest && (LOWER.test(rest) || ",;:".includes(rest[0]!))) continue;
    spans.push([s0, e]);
    s0 = e;
  }
  if (trimStart(seg.slice(s0))) spans.push([s0, seg.length]);
  const out: Span[] = [];
  for (let [a, b] of spans) {
    const part = seg.slice(a, b);
    a += part.length - trimStart(part).length;
    b = a + trimEnd(seg.slice(a, b)).length;
    if (b > a && words(seg.slice(a, b)).length) out.push([a0 + a, a0 + b]);
  }
  return out;
}

// Paragraph and sentence index of an offset: the block that holds it (or the last one before it) and the sentence
// of that block that holds it (or the last one that starts before it), 0 when there is none.
export function locate(text: string, bl: readonly Block[], offset: number, sentenceCache?: Map<number, Span[]>): [number, number] {
  if (!bl.length) return [0, 0];
  let p = 0;
  for (let i = 0; i < bl.length && bl[i]!.start <= offset; i++) p = i;
  let ss = sentenceCache?.get(p);
  if (!ss) {
    ss = sentences(text, bl[p]!);
    sentenceCache?.set(p, ss);
  }
  let s = 0;
  ss.forEach(([a], j) => {
    if (a <= offset) s = j;
  });
  return [p, s];
}

// Capitalised words of a sentence other than its first word (names, products, acronyms).
function names(text: string, [a, b]: Span): string[] {
  return words(text.slice(a, b)).slice(1).filter((w) => w.length > 1 && UPPER_INITIAL.test(w) && !NOT_NAMES.has(w));
}

// The last paragraph of a text of three or more paragraphs, when it brings no number, name or code the text has
// not used before.
export function closingNoNew(text: string): Span[] {
  const bl = blocks(text);
  const paras = bl.filter((b) => b.kind === "para" && sentences(text, b).length);
  if (paras.length < 3) return [];
  const last = paras.at(-1)!;
  if (text.slice(last.start, last.end).includes("`") || mask(text).slice(last.start, last.end).includes("|")) return [];
  const before = text.slice(0, last.start);
  const wordsBefore = new Set(words(before));
  const numbersBefore = new Set(before.match(NUMBER_RE) ?? []);
  const ss = sentences(text, last);
  if (ss.some((sp) => names(text, sp).some((n) => !wordsBefore.has(n)))) return [];
  if ((text.slice(last.start, last.end).match(NUMBER_RE) ?? []).some((n) => !numbersBefore.has(n))) return [];
  return [[ss[0]![0], ss.at(-1)![1]]];
}

const WH_WORDS = new Set(["what", "why", "how", "where", "when", "who", "which"]);
const HEADING_LEAD_RE = /^[ \t#*_]*(?:[0-9]+[.)][ \t]*)?/;
const HEADING_TRAIL_RE = /[ \t#*_:]+$/;

// Headings (not the first block, which is the title, and not the last) that open with a question word and go on as a
// clause: "What I learned", "Why it matters". A question that ends with "?" (a FAQ entry) and a task title
// "How to ..." are left alone: people title documentation that way.
export function whHeading(text: string): Span[] {
  const bl = blocks(text);
  const out: Span[] = [];
  bl.forEach((b, i) => {
    if (i === 0 || i === bl.length - 1 || b.kind !== "heading") return;
    const core = text.slice(b.start, b.end).replace(HEADING_LEAD_RE, "").replace(HEADING_TRAIL_RE, "");
    const ws = words(core).map((w) => w.toLowerCase());
    if (ws.length >= 2 && WH_WORDS.has(ws[0]!) && !core.endsWith("?") && !(ws[0] === "how" && ws[1] === "to")) out.push([b.start, b.end]);
  });
  return out;
}

// Closed classes for the rules on a phrase without a verb set off after a noun or a clause. No nouns or adjectives
// stand here, and the only verbs are the auxiliaries and the irregular forms.
const closed = (s: string) => new Set(s.split(" "));
const HUNG_DET = closed("a an the its his her their our my your");
const HUNG_ARTICLE = closed("a an the");
const HUNG_DEM = closed("this that these those");
// Words that take a single noun: after one of them and one word, a word in -s is a verb ("each class stands for").
const HUNG_SINGULAR = closed("a an each every one another");
const HUNG_AUX = closed(
  "is are was were be been being am has have had do does did will would can could shall should may might must " +
  "isn't aren't wasn't weren't don't doesn't didn't won't can't couldn't wouldn't shouldn't hasn't haven't hadn't " +
  "it's that's there's here's he's she's i'm we're they're you're i've we've they've you've i'd we'd they'd you'd " +
  "he'd she'd i'll we'll they'll you'll it'll",
);
const HUNG_SUBJ = closed("i you he she it we they there");
const HUNG_NONFINITE = closed("be being been");
// Adverbs that link a sentence to the one before; one of them before a comma is no noun ("Therefore, ...").
const HUNG_ADVERB = closed(
  "therefore nevertheless nonetheless however meanwhile moreover furthermore instead thus hence indeed besides " +
  "otherwise also still yet again then now today here there later earlier first second third finally likewise anyway",
);
// A pronoun after a word that is no preposition makes a clause ("the way it works", "the sun hit them").
const HUNG_PRON = closed("i you he she it we they me him us them");
const HUNG_OBJ = closed("me him us them");
// Words that stand before a verb, not inside a description.
const HUNG_CLAUSE = closed("there not never always often already still also just usually sometimes rarely");
const HUNG_SUB = closed("who whom whose which that what how why while when where because as after before since until if unless though although whereas once");
const HUNG_CONJ = closed("and or but nor plus then so yet");
const HUNG_WH_REL = closed("which whom whose");
const HUNG_PREP = closed(
  "of in on at to for with by from into onto over under about above below across after against along among around " +
  "before behind beneath beside besides between beyond despite down during except inside like near off out outside " +
  "past per since than through throughout till toward towards until up upon via within without",
);
// Words that open a fronted part: subordinators, prepositions, conjunctions, "every"/"each" ("Every time ...") and
// the words in -ever ("Whatever the reason, ...").
const HUNG_FRONT = new Set([...HUNG_SUB, ...HUNG_PREP, ...HUNG_CONJ, ...closed("every each whenever wherever however whatever whoever whichever")]);
// Words in -ing that are a preposition or a pronoun, not a participle.
const HUNG_NOT_ING = closed("during nothing something anything everything");
// Participles that have become prepositions: left alone, but counted when asked (hungSpans with prepLike).
const HUNG_PREPLIKE = closed("including excluding regarding concerning considering following according depending pending barring assuming given provided");
// The irregular verb forms of English, a closed set like the auxiliaries: past forms that are never participles
// (a finite verb), participles that are never past forms, and forms that are both.
const HUNG_PAST_ONLY = closed(
  "arose awoke became began bit blew broke chose came drank drove ate fell flew forbade forgave forgot froze gave " +
  "went grew hid knew lay rode rang rose ran saw shook shrank sang sank spoke sprang stole stank strove swore swam " +
  "took tore threw trod woke wore wove wrote withdrew undertook overcame overtook mistook",
);
const HUNG_PART_ONLY = closed(
  "arisen awoken borne born beaten begun bitten blown broken chosen done drawn drunk driven eaten fallen flown " +
  "forbidden forgiven forgotten frozen given gone grown hidden known lain ridden risen seen shaken shown shrunk sung " +
  "sunk spoken sprung stolen striven sworn swum taken torn thrown trodden woken worn woven written withdrawn " +
  "undertaken overcome overtaken mistaken proven gotten",
);
const HUNG_PAST_PART = closed(
  "bent bound bled bred brought built burnt bought caught clung crept dealt dug fed felt fought found fled flung " +
  "hung heard held kept knelt laid led leant learnt left lent lost made meant met paid said sought sold sent shot " +
  "slept slid smelt sped spent spilt spun spat stood stuck stung strung swept swung taught told thought understood " +
  "wept won wrung got sat",
);
// Forms that are present, past and participle at once: a verb inside a description, never a participle opener.
const HUNG_SAME_FORM = closed("bet burst cast cost cut hit hurt let put quit read rid set shed shut split spread thrust upset");
const HUNG_COMPARE = closed("more less fewer better worse");
// What opens a description besides an article or a possessive: a number, also as a word; a quantifier, "only" or
// "just" ("..., just a PIN of 4 digits", "..., only newer"); a word of degree before a number, an article or a
// quantifier ("about 40", "nearly a third", "exactly the", "almost all").
const HUNG_NUMBER = closed(
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen " +
  "eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion dozen half",
);
const HUNG_QUANT = closed("every each some most mostly all both many few several only just");
// "A little", "a bit", "a lot": an amount said of the verb, not a description.
const HUNG_AMOUNT = closed("little bit lot");
const HUNG_DEGREE = closed("nearly almost roughly exactly barely precisely approximately");
const HUNG_DEGREE_NUM = closed("about around over under"); // prepositions: a word of degree only before a number
const HUNG_MONTH = closed("january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec");
// The typographic quotes, dashes and the ellipsis, by code: the repository holds no em dash character.
const APOS = String.fromCharCode(0x2019), QUOTES = String.fromCharCode(0x201c, 0x201d);
const EN_DASH = String.fromCharCode(0x2013), EM_DASH = String.fromCharCode(0x2014), ELLIPSIS = String.fromCharCode(0x2026);
const HUNG_TOKEN_RE = new RegExp(`[\\p{L}\\p{N}]+(?:[-'${APOS}.][\\p{L}\\p{N}]+)*`, "gu");
// A bold lead-in that ends a sentence ("**Check the law first.** In the UK ..."): the sentence starts after it.
const HUNG_LEAD_RE = /^[\s\S]*(?:[.:!?]\*\*|\*\*[.:!?])[ \t\r\n]+/;
// A full stop ends the sentence; an exclamation is an aside of its own.
const HUNG_END_RE = new RegExp(`[.]["')\\]${QUOTES}${APOS}]*$`);
// Where a description is hung on: a comma, a semicolon, a spaced hyphen or en dash, an em dash.
const HUNG_SEP_RE = new RegExp(`[,;][ \\t\\r\\n]+|[ \\t]+[-${EN_DASH}][ \\t]+|[ \\t]*${EM_DASH}[ \\t]*`, "g");
// A colon that opens what follows it.
const HUNG_COLON_RE = /:[ \t\r\n]/;
// A Markdown link counts by its text.
const HUNG_LINK_RE = /\[([^\]\n]*)\]\([^)\n]*\)/g;
// A tail with code, a colon, brackets, quotes, emphasis or an ellipsis is not a plain description.
const HUNG_TAIL_BAD_RE = new RegExp(`[|:()[\\]"*_>${QUOTES}${ELLIPSIS}]`);
const HUNG_QUOTED_RE = new RegExp(`[()[\\]"${QUOTES}]`);
const HUNG_ING_RE = /^[a-z]{3,}ing$/;
// An -ing word that opens a fronted part, the short ones too ("Using the proxy pattern, ...").
const HUNG_ING_FRONT_RE = /^[a-z]{2,}ing$/;
const HUNG_ED_RE = /^[a-z]{2,}ed$/;
const HUNG_PART_ED_RE = /^[a-z]{2,}[^e]ed$/;
const HUNG_VERB_RE = /^[a-z]{3,}(?:s|ed)$/;
const HUNG_NOT_VERB_RE = /(?:ss|us|is)$/;
const HUNG_ER_RE = /^[a-z]{2,}er$/;
const HUNG_YEAR_RE = /^(?:1[0-9]|20)[0-9]{2}$/;
const DIGIT0 = /^[0-9]/;

const hungTokens = (s: string) => (s.match(HUNG_TOKEN_RE) ?? []).map((w) => w.toLowerCase().replaceAll(APOS, "'"));
const isIng = (w: string) => HUNG_ING_RE.test(w) && !HUNG_NOT_ING.has(w);
const isNum = (w: string) => DIGIT0.test(w) || (w !== "" && w.split("-").every((p) => HUNG_NUMBER.has(p)));
const isComparative = (w: string) => HUNG_COMPARE.has(w) || HUNG_ER_RE.test(w);
const delink = (s: string) => s.replace(HUNG_LINK_RE, "$1");
const isPastPart = (w: string) => HUNG_PART_ONLY.has(w) || HUNG_PAST_PART.has(w) || HUNG_PART_ED_RE.test(w);
// A word that may be a verb: in -s or -ed, or an irregular form that may be a past.
const isWeakVerb = (w: string) => (HUNG_VERB_RE.test(w) && !HUNG_NOT_VERB_RE.test(w)) || HUNG_PAST_PART.has(w) || HUNG_SAME_FORM.has(w);
const HUNG_CLOSED = new Set([...HUNG_DET, ...HUNG_PRON, ...HUNG_SUB, ...HUNG_CONJ, ...HUNG_PREP, ...HUNG_QUANT, ...HUNG_DEGREE,
  ...HUNG_NUMBER, ...HUNG_AUX, ...HUNG_CLAUSE, ...HUNG_FRONT]);

// True when the words open with a finite verb, after one adverb at most: an auxiliary or a past form ("said",
// "came"), or a word in -s or -ed that is not the first of a list ("apples and plums").
function hungVerbStart(ws: readonly string[]): boolean {
  let i = 0;
  if (HUNG_CLAUSE.has(ws[0] ?? "") || (ws[0] ?? "").endsWith("ly")) i = 1;
  const w = ws[i] ?? "";
  if (HUNG_AUX.has(w) || HUNG_PAST_ONLY.has(w)) return true;
  return isWeakVerb(w) && ws.length > i + 1 && !HUNG_CONJ.has(ws[i + 1]!);
}

// True when the words hold a finite verb: an auxiliary, a past form no article stands before, or a subject pronoun
// followed by a word of an open class.
const hungFinite = (ws: readonly string[]) => ws.some((w, i) => (HUNG_AUX.has(w) && !HUNG_NONFINITE.has(w)) ||
  (HUNG_PAST_ONLY.has(w) && !HUNG_AMOUNT.has(w) && !HUNG_DET.has(ws[i - 1] ?? "")) ||
  (HUNG_SUBJ.has(w) && ws[i + 1] !== undefined && !HUNG_CLOSED.has(ws[i + 1]!)));

// A subject pronoun, also in a contraction ("I've", "they're").
const isSubj = (w: string) => HUNG_SUBJ.has(w) || (w.includes("'") && HUNG_SUBJ.has(w.slice(0, w.indexOf("'"))));

// A verb at position i that is no auxiliary: a word in -s or -ed or an irregular form after a word of an open class,
// before its object ("the paper kept those years", "every computer uses it"). Before a preposition it may be a
// plural or a participle ("good reasons to", "a blog built in Laravel").
const hungVerbAt = (ws: readonly string[], i: number) => {
  const w = ws[i] ?? "", p = ws[i - 1] ?? "", n = ws[i + 1] ?? "";
  return i >= 1 && isWeakVerb(w) && p !== "" && !HUNG_CLOSED.has(p) && !isNum(p) && !isIng(p) &&
    (HUNG_DET.has(n) || HUNG_DEM.has(n) || HUNG_PRON.has(n) || isNum(n));
};

// True when the words hold a clause: a finite verb, a verb before its object, or a word before an object pronoun
// ("that cost us").
const hungClause = (ws: readonly string[]) => hungFinite(ws) ||
  ws.some((w, i) => hungVerbAt(ws, i) || (i >= 1 && HUNG_OBJ.has(w) && !HUNG_CLOSED.has(ws[i - 1]!)));

// True when the words after a conjunction open a clause of their own: a subject pronoun, or a subject followed by
// its verb ("somebody's first job was", "every computer uses it"). A pronoun after the first word means a clause
// inside a noun phrase ("any other date you choose").
function hungJoinedClause(ws: readonly string[]): boolean {
  if (isSubj(ws[0] ?? "") && ws.length > 1) return true;
  for (let i = 0; i < Math.min(ws.length, 8); i++) {
    const w = ws[i]!;
    if (i > 0 && HUNG_PRON.has(w)) return false;
    if ((HUNG_AUX.has(w) && !HUNG_NONFINITE.has(w)) || (HUNG_PAST_ONLY.has(w) && !HUNG_AMOUNT.has(w) && !HUNG_DET.has(ws[i - 1] ?? "")) ||
      hungVerbAt(ws, i)) return true;
  }
  return false;
}

// The words that open a description: start is the first word after them, det says the last of them is an article
// (no verb can follow it at once), num that they hold a number, ly that the first is an adverb in -ly ("mostly").
type HungOpener = { start: number; det: boolean; num: boolean; ly: boolean };
function hungOpener(tw: readonly string[]): HungOpener | null {
  let i = 0;
  while (i < 2 && HUNG_DEGREE.has(tw[i] ?? "")) i++;
  if (HUNG_DEGREE_NUM.has(tw[i] ?? "") && isNum(tw[i + 1] ?? "")) i++;
  let quant = false, det = false, num = false;
  if (HUNG_QUANT.has(tw[i] ?? "")) {
    quant = true;
    i++;
    if (tw[i] === "of") i++;
  }
  if (HUNG_DET.has(tw[i] ?? "")) {
    det = true;
    i++;
  }
  while (isNum(tw[i] ?? "")) {
    num = true;
    det = false;
    i++;
  }
  // "two of whom ...", "three of them".
  if (num && tw[i] === "of") i++;
  // A rate: "40 a month".
  if (num && (tw[i] === "a" || tw[i] === "an")) {
    det = true;
    i++;
  }
  if (!quant && !det && !num) return null;
  const w0 = tw[0]!;
  return { start: i, det, num, ly: w0.endsWith("ly") && (HUNG_DEGREE.has(w0) || HUNG_QUANT.has(w0)) };
}

// True when the tail, as far as closed classes tell, describes a thing and holds no verb of its own.
function hungDescription(tw: readonly string[], op: HungOpener): boolean {
  // The description runs to the first subordinating word after its opening words; "all of which ..." is a clause.
  let cut = tw.findIndex((w, i) => i > 0 && i >= op.start && HUNG_SUB.has(w));
  if (cut >= 0 && cut <= op.start) return false;
  // A comparison ("the same as you would"), and a manner or a time after the opening words: a preposition right
  // after them ("all in a very organized fashion", "mostly in the bran"), or a number that closes on "at a time" or
  // "in a row" ("one sip at a time", "three times in a row").
  if (cut >= 0 && (tw[cut] === "as" || tw[cut] === "than")) return false;
  // A relative clause after a preposition: "the ethics of which I now struggle with".
  if (cut >= 0 && cut - op.start <= 3 && HUNG_PREP.has(tw[cut - 1]!) && HUNG_WH_REL.has(tw[cut]!)) return false;
  // "only" or "just" before a verb: "just check out the job boards".
  if (op.start === 1 && (tw[0] === "only" || tw[0] === "just")) {
    const next = tw[2] ?? "";
    if (HUNG_DET.has(next) || HUNG_PRON.has(next) || HUNG_PREP.has(next)) return false;
  }
  if (HUNG_PREP.has(tw[op.start] ?? "")) return false;
  const n = tw.length;
  if (op.num && n >= 3 && HUNG_PREP.has(tw[n - 3]!) && (tw[n - 2] === "a" || tw[n - 2] === "an")) return false;
  if (cut < 0) cut = tw.length;
  const np = tw.slice(0, cut);
  // The relative clause after the noun may run long ("a small open-source app that shows ..."); the noun may not.
  if (np.length > 16) return false;
  // An auxiliary, a past form that no article stands before ("the dog ran away", but "a saw"), a word that stands
  // before a verb, or a pronoun after a word that is no preposition ("the next day we left") makes a clause. An object
  // pronoun before a preposition that ends the phrase belongs to a clause inside it ("the parts people ask us for").
  const stranded = HUNG_PREP.has(np.at(-1)!);
  if (np.some((w, i) => HUNG_AUX.has(w) ||
    (i >= op.start && (HUNG_CLAUSE.has(w) || (HUNG_PAST_ONLY.has(w) && !HUNG_AMOUNT.has(w) && !HUNG_DET.has(np[i - 1] ?? "")))) ||
    (i > 0 && HUNG_PRON.has(w) && !HUNG_PREP.has(np[i - 1]!) && !(stranded && HUNG_OBJ.has(w))))) return false;
  // A conjunction joins items of a list ("a melon and 3 pears", "..., a sample when there is one and a few edge
  // cases"), unless an adverb in -ly opens the description ("mostly sports results and small ads").
  if (!op.ly && np.some((w) => HUNG_CONJ.has(w))) return false;
  if (!op.ly && tw.some((w, i) => HUNG_CONJ.has(w) && (HUNG_DET.has(tw[i + 1] ?? "") || isNum(tw[i + 1] ?? "")))) return false;
  // Among the next words, a word in -s or -ed at the end or before a word that is no preposition, subordinator or
  // conjunction reads as a verb ("the job stops", "the towel catches the spray", "67 becomes 134", "all agreed");
  // right after an article or an adverb in -ly stands none ("a shared gondola", "mostly sports results").
  // After a word that takes a single noun and one word, a word in -s is a verb ("each class stands for one table").
  if (HUNG_SINGULAR.has(tw[0]!) && op.start === 1 && !HUNG_CLOSED.has(tw[1]!) && !HUNG_ING_FRONT_RE.test(tw[1]!) &&
    /s$/.test(tw[2] ?? "") && isWeakVerb(tw[2]!)) return false;
  const from = op.det || op.ly ? op.start + 1 : op.start;
  for (let i = from; i < Math.min(np.length, from + 3); i++) {
    const w = np[i]!;
    if (!isWeakVerb(w)) continue;
    // A preposition stands before no participle: "the ones without stayed at less than half" is a clause.
    if (HUNG_ED_RE.test(w) && HUNG_PREP.has(np[i - 1] ?? "")) return false;
    const next = tw[i + 1];
    if (next === undefined || (!HUNG_PREP.has(next) && !HUNG_SUB.has(next) && !HUNG_CONJ.has(next))) return false;
  }
  return true;
}

// True when the head before the separator is a complete sentence that the tail can hang on: no colon in it, no
// fronted part that the tail would be the clause of ("If the copy fails, the job stops"), no list that the tail
// would end ("We bought apples, pears, the big melons"), no date or comparison that the tail completes.
function hungHead(head: string, tw: readonly string[]): boolean {
  const hw = hungTokens(head);
  // Four words at least, or three with an auxiliary ("I'm Ilse Brandt").
  if (hw.length < (hw.some((w) => HUNG_AUX.has(w)) ? 3 : 4) || head.includes(":")) return false;
  // A date: "January 28, 2017 caught ...". A comparison: "The higher the price, the greater the risk".
  const last = hw.at(-1)!;
  // A head that ends on an article or a preposition lost its end to code or markup ("built around an ...").
  if (HUNG_DET.has(last) || HUNG_PREP.has(last)) return false;
  if (HUNG_YEAR_RE.test(tw[0]!) && (DIGIT0.test(last) || HUNG_MONTH.has(last))) return false;
  if (tw[0] === "the" && isComparative(tw[1] ?? "") && hw[0] === "the" && isComparative(hw[1]!)) return false;
  // A fronted part ("If the copy fails, ...", "Every time ..., ...", "Years after the war, ...", "Using the proxy
  // pattern, ..."), also after an opening conjunction: silent, unless a clause with a subject pronoun stands between
  // it and the tail. "One of its disks ..." is a subject, not a fronted part.
  const parts = head.split(HUNG_SEP_RE);
  const [w0 = "", w1 = ""] = HUNG_CONJ.has(hw[0]!) ? hw.slice(1) : hw;
  // A head of one part that opens with a preposition but holds a clause ("In March 2025 that cost us 140 kg") is
  // a sentence: the tail cannot be its clause.
  // After a word that is a preposition and a subordinator ("Since 2019 I've spent ..."), only a subject pronoun
  // after the second word shows the clause: "Since I came home" is the fronted part itself.
  const clause = parts.length === 1 && HUNG_PREP.has(w0) && (HUNG_SUB.has(w0)
    ? hw.some((w, i) => i >= 2 && isSubj(w) && !HUNG_PREP.has(hw[i - 1]!) && !HUNG_SUB.has(hw[i - 1]!))
    : hw.some((w, i) => (HUNG_AUX.has(w) && !HUNG_NONFINITE.has(w)) || HUNG_PAST_ONLY.has(w) || (i > 0 && HUNG_PRON.has(w) && !HUNG_PREP.has(hw[i - 1]!))));
  const fronted = !clause && (HUNG_FRONT.has(w0) || HUNG_ING_FRONT_RE.test(w0) || HUNG_ED_RE.test(w0) ||
    (!HUNG_SUBJ.has(w0) && !HUNG_DET.has(w0) && w1 !== "of" && HUNG_FRONT.has(w1)) || (w0 === "the" && HUNG_COMPARE.has(w1)));
  let prev = hungTokens(parts.at(-1)!);
  const joined = HUNG_CONJ.has(prev[0] ?? "");
  if (joined) prev = prev.slice(1);
  // The part before the tail is a clause with a subject pronoun ("..., we found a pallet of 96 jars of it"): what
  // stands before it is a fronted part or a clause of its own, not a list.
  const ownClause = parts.length > 1 && isSubj(prev[0] ?? "");
  if (fronted && !ownClause) return false;
  if (parts.length > 1 && !ownClause) {
    // A list: the part before the tail is short or opens like a noun phrase, the sentence opens with one, or a part
    // after the first holds a conjunction inside it ("..., matching tables and a stereo, the cabinet").
    if (prev.length <= 3 || HUNG_DET.has(prev[0]!) || isNum(prev[0]!) || HUNG_DET.has(hw[0]!) || isNum(hw[0]!)) return false;
    if (parts.slice(1).some((p) => hungTokens(p).some((w, i) => i > 0 && HUNG_CONJ.has(w)))) return false;
    // The part before the tail is itself fronted: "..., and when I put it back, ...".
    if (HUNG_SUB.has(prev[0]!) || HUNG_PREP.has(prev[0]!)) return false;
  }
  // A fronted part inside the clause: "I knew that after twenty minutes, my chest ...".
  return !prev.some((w, i) => i > 0 && (HUNG_SUB.has(prev[i - 1]!) || HUNG_CONJ.has(prev[i - 1]!)) && HUNG_FRONT.has(w) && !HUNG_CONJ.has(w));
}

// What a phrase set off after a noun or a clause is: an apposition (opens with an article or a possessive), a
// measure or a state (opens with a number, a quantifier or "only"), a participle in -ing or a past participle, or a
// participle that has become a preposition ("including", "according to"), which no rule marks.
export type HungKind = "apposition" | "measure" | "ing" | "past" | "prep";
export type HungSpan = [number, number, HungKind];

// The kind of description the words are, or null. raw holds the same words in their case.
function hungDescKind(tw: readonly string[], raw: readonly string[]): HungKind | null {
  // "a little", "a bit", "a lot": an amount said of the verb.
  if (tw.length === 2 && (tw[0] === "a" || tw[0] === "an") && HUNG_AMOUNT.has(tw[1]!)) return null;
  const op = hungOpener(tw);
  if (!op || op.start >= tw.length) return null;
  // A date or an address: "Monday, 5 May", "London, 221B Baker Street".
  if (op.num && (HUNG_MONTH.has(tw[op.start]!) || UPPER_INITIAL.test(raw[op.start] ?? ""))) return null;
  if (!hungDescription(tw, op)) return null;
  return !op.num && tw.slice(0, op.start).some((w) => HUNG_DET.has(w)) ? "apposition" : "measure";
}

// The kind of participle phrase the words are, or null: an -ing form, or a past participle followed by a
// preposition or "as" ("built from billions of words", "pushed to the back"). A verb of its own before any
// subordinator or subject makes it a clause ("cooking is my passion", "cooling them would make the board work");
// so does a conjunction before a subject.
function hungPartKind(tw: readonly string[]): HungKind | null {
  const w = tw[0]!;
  if (HUNG_PREPLIKE.has(w)) return "prep";
  let kind: HungKind;
  if (isIng(w)) {
    // "morning and evening", "swimming or cycling": nouns in a list. "sparkling water", "masking tape": a noun.
    if (HUNG_CONJ.has(tw[1] ?? "")) return null;
    if (tw.length === 2 && !HUNG_CLOSED.has(tw[1]!) && !tw[1]!.endsWith("ly")) return null;
    kind = "ing";
  } else if (isPastPart(w)) {
    const n1 = tw[1] ?? "", n2 = tw[2] ?? "";
    if (!HUNG_PREP.has(n1) && n1 !== "as" && !(n1.endsWith("ly") && HUNG_PREP.has(n2))) return null;
    kind = "past";
  } else return null;
  if (tw.length > 20) return null;
  let inner = false;
  for (let i = 1; i < tw.length; i++) {
    const x = tw[i]!, p = tw[i - 1]!;
    if (HUNG_CONJ.has(p) && HUNG_SUBJ.has(x)) return null;
    // Two -ing phrases joined by "or" are a choice between them ("which is better, saving time or saving space").
    if (p === "or" && isIng(x)) return null;
    const finite = (HUNG_AUX.has(x) && !HUNG_NONFINITE.has(x)) || HUNG_PAST_ONLY.has(x);
    // A finite verb right after the verb of a clause inside the phrase belongs to a sentence whose subject the
    // phrase is: "seeing what works is part of the fun", "doing what you do is ...".
    if (inner && finite && i >= 2 && (HUNG_SUB.has(tw[i - 2]!) || HUNG_SUBJ.has(tw[i - 2]!)) &&
      ((/s$/.test(p) && isWeakVerb(p)) || p === "do" || p === "does" || p === "did")) return null;
    if (HUNG_SUB.has(x) || HUNG_SUBJ.has(x)) inner = true;
    // A clause after a noun without "that" holds a verb of its own: "billions of words people wrote before ...".
    // An auxiliary there is the verb of a sentence: "eating fresh fruit was ...".
    else if (!inner && finite && !(HUNG_PAST_ONLY.has(x) && i >= 3 && !HUNG_CLOSED.has(p) && !HUNG_CLOSED.has(tw[i - 2]!) &&
      !isNum(p) && !isNum(tw[i - 2]!))) return null;
  }
  return kind;
}

// The noun a description in the middle of a sentence follows, before the verb: a short phrase with no clause in it
// and no fronted part ("Joss Whitcombe", "Small statistical models in the CLI"), not a linking adverb alone
// ("Therefore, ...").
function hungNounSide(ws: readonly string[]): boolean {
  if (ws.length === 0 || ws.length > 12) return false;
  const last = ws.at(-1)!;
  if (HUNG_CLOSED.has(last) && !HUNG_NUMBER.has(last)) return false;
  if (ws.length === 1 && (HUNG_ADVERB.has(last) || last.endsWith("ly"))) return false;
  if (HUNG_PREP.has(ws[0]!) || HUNG_CONJ.has(ws[0]!) || isIng(ws[0]!) || isPastPart(ws[0]!) || HUNG_ED_RE.test(ws[0]!)) return false;
  return !ws.some((w) => HUNG_AUX.has(w) || HUNG_PAST_ONLY.has(w) || HUNG_PRON.has(w) || HUNG_SUB.has(w) || HUNG_CLAUSE.has(w));
}

type HungSeg = { start: number; end: number; sep: string; text: string; tw: string[]; raw: string[]; open: boolean };

// The class of a separator: comma, semicolon or dash.
const sepClass = (s: string) => {
  const c = s.trim()[0] ?? "";
  return c === "," || c === ";" ? c : "-";
};

// Every phrase without a verb of its own that is set off by a comma or a dash after a noun or a clause it
// specifies, in the middle of a sentence or at its end, with its kind: "Joss Whitcombe, the editor, said yes",
// "we found 96 jars of it, 3 days past its date", "Small statistical models in the CLI, built from billions of
// words, mark ...", "I've spent my Saturdays at the food bank, sorting donations and packing bags". At the end the
// same after a semicolon, and as a fragment after the full stop that opens with a number ("... 96 jars of it. 3
// days past its date."). What follows a colon is left alone. Where the words cannot tell, the rule says nothing: a
// phrase that may hold a verb, a fronted part before it, a list, brackets, a title or a name (a capital), a phrase
// that opens with a preposition or a conjunction. With prepLike, participles that have become prepositions come
// too, as kind "prep".
export function hungSpans(text: string, prepLike = false): HungSpan[] {
  const m = mask(text);
  const out: HungSpan[] = [];
  const push = (a: number, b: number, k: HungKind) => {
    if (k !== "prep" || prepLike) out.push([a, b, k]);
  };
  for (const b of blocks(text)) {
    let prevBody: string | null = null;
    for (const [s, e] of sentences(text, b)) {
      let seg = m.slice(s, e);
      const lead = HUNG_LEAD_RE.exec(seg);
      const s0 = s + (lead ? lead[0].length : 0);
      seg = m.slice(s0, e);
      const end = HUNG_END_RE.exec(seg);
      const before = lead ? null : prevBody;
      prevBody = end ? seg.slice(0, end.index) : null;
      if (!end) continue;
      let body = seg.slice(0, end.index);
      // What follows a colon is left alone.
      const colon = HUNG_COLON_RE.exec(body);
      if (colon) body = body.slice(0, colon.index);
      const segs: HungSeg[] = [];
      let at = 0, sep = "";
      for (const c of [...body.matchAll(HUNG_SEP_RE), null]) {
        const stop = c ? c.index : body.length;
        const t = delink(body.slice(at, stop));
        const first = t.match(HUNG_TOKEN_RE)?.[0] ?? "";
        segs.push({
          start: at, end: stop, sep, text: t, tw: hungTokens(t), raw: t.match(HUNG_TOKEN_RE) ?? [],
          open: !HUNG_TAIL_BAD_RE.test(t) && first !== "" && first === t.slice(0, first.length) && (LOWER.test(first) || DIGIT0.test(first)),
        });
        if (c) {
          at = c.index + c[0].length;
          sep = c[0];
        }
      }
      const n = segs.length;
      const headOf = (k: number) => delink(body.slice(0, segs[k]!.start - segs[k]!.sep.length));
      const kindOf = (g: HungSeg) => (g.open && g.tw.length >= 2 && g.tw.length <= 40 ? hungDescKind(g.tw, g.raw) ?? hungPartKind(g.tw) : null);
      // An -ing phrase after a part that opens or ends with an -ing word is a list of them ("learning new
      // languages, learning to cook, learning to stitch"; "Its price is listening, choosing ...").
      // An -ing word with a noun after an article and one word is the second of two adjectives ("under a single,
      // appealing title", "with a quiet, grudging sense of relief").
      // Two -ing phrases joined by "and" after a part that ends in a short -ing phrase hang on one verb or
      // preposition: "Most of the work is finding an idea, drafting it and editing it".
      const gerunds = (k: HungKind, p: HungSeg, g: HungSeg) => (k === "ing" || k === "prep") && (isIng(p.tw[0] ?? "") ||
        isIng(p.tw.at(-1) ?? "") || (HUNG_ARTICLE.has(p.tw.at(-2) ?? "") && !HUNG_CLOSED.has(g.tw[1]!) && !g.tw[1]!.endsWith("ly")) ||
        (p.tw.slice(-4).some(isIng) && g.tw.some((w, j) => j > 0 && HUNG_CONJ.has(g.tw[j - 1]!) && isIng(w))));
      if (n >= 2) {
        // The end: a phrase after the last separator of a complete sentence.
        const g = segs[n - 1]!;
        const k = kindOf(g);
        const semi = sepClass(g.sep) === ";";
        // Items set apart by semicolons are a list; after a semicolon an article mostly opens a clause of its own
        // ("...; the facts stay"); "my friend" at the end is direct address.
        const ok = k !== null && !(semi && (segs.slice(1, -1).some((x) => sepClass(x.sep) === ";") || HUNG_DET.has(g.tw[0]!))) &&
          !(g.tw[0] === "my" && g.tw.length <= 3) && !gerunds(k, segs[n - 2]!, g);
        // A head that opens like a noun phrase and holds no finite verb starts a list, before a colon ("The calcium
        // in your bones, the iron in your blood: all of it ...") or as the first of three parts.
        const nounList = (h: string) => {
          const hw = hungTokens(h);
          return (HUNG_DET.has(hw[0] ?? "") || isNum(hw[0] ?? "")) && !hungFinite(hw);
        };
        // A tail that opens with a quantifier and no article or number needs a clause before it: in "My children
        // and their friends, all come out to play" it is the verb of a list of subjects.
        const op = k === "measure" ? hungOpener(g.tw) : null;
        const bare = op !== null && !op.det && !op.num && !hungClause(hungTokens(headOf(n - 1)));
        if (ok && !bare && !(colon && nounList(headOf(n - 1)))) {
          const head = headOf(n - 1);
          // A chain: "I'm Ilse Brandt, one of 2 developers at the Gazette, the daily paper of a town of 60,000
          // people". The two descriptions open differently: "It is the woman next door, the girl in the classroom,
          // the stranger on the bus" is a list. After a verb the last part is its object and the first a
          // description before it: "we found, 3 days past its date, a pallet of 96 jars of it".
          const p = segs[n - 2]!;
          const h0 = hungTokens(headOf(n - 2)), last0 = h0.at(-1) ?? "";
          const afterVerb = HUNG_AUX.has(last0) || HUNG_PAST_ONLY.has(last0) || isWeakVerb(last0) || isPastPart(last0);
          const pk = n >= 3 && sepClass(p.sep) === "," && sepClass(g.sep) === "," && p.tw.length >= 4 && p.tw[0] !== g.tw[0] &&
            (HUNG_DET.has(p.tw[0]!) || isNum(p.tw[0]!)) && !nounList(headOf(n - 2)) && !afterVerb ? kindOf(p) : null;
          if ((pk === "apposition" || pk === "measure") && hungHead(headOf(n - 2), p.tw)) {
            out.push([s0 + p.start, s0 + p.end, pk]);
            push(s0 + g.start, s0 + g.end, k);
          } else if (hungHead(head, g.tw)) push(s0 + g.start, s0 + g.end, k);
        }
      }
      // The middle: a phrase between two commas or two dashes after a noun, before the verb of that noun
      // ("Joss Whitcombe, the editor, said yes") or before ", and" with a clause ("4,500 are still missing, mostly
      // sports results and small ads, and somebody's first job was ...").
      for (let i = 1; i < n - 1; i++) {
        const g = segs[i]!, nx = segs[i + 1]!;
        if (sepClass(g.sep) !== sepClass(nx.sep) || sepClass(g.sep) === ";") continue;
        const k = kindOf(g);
        if (k === null || gerunds(k, segs[i - 1]!, g)) continue;
        // A short lowercase part before the noun side makes a list ("vinyl applicator, masking tape, ladder"); a
        // quote or a bracket before it makes a quoted example ('("Joss Whitcombe, the editor, said yes")').
        if (i >= 2 && segs[i - 1]!.open && segs[i - 1]!.tw.length <= 3) continue;
        if (HUNG_QUOTED_RE.test(segs[i - 1]!.text)) continue;
        // The quantifier of the noun before it again: a list of subjects ("every ship, every mod, will have to ...").
        if (HUNG_QUANT.has(g.tw[0]!) && segs[i - 1]!.tw.at(-2) === g.tw[0]) continue;
        const part = k === "ing" || k === "past" || k === "prep";
        const w = nx.tw[0] ?? "", w1 = nx.tw[1] ?? "";
        // Before the verb of the noun: a finite verb, or after a participle any word of an open class ("built from
        // billions of words, mark ..."), unless "and" follows it: "designed to snoop, listen and emulate" is a list.
        const verb = hungNounSide(segs[i - 1]!.tw) && (hungVerbStart(nx.tw) ||
          (part && nx.tw.length >= 2 && LOWER.test(nx.raw[0] ?? "") && !HUNG_CLOSED.has(w) && !isIng(w) && !isNum(w) &&
            !HUNG_CONJ.has(w1)));
        // Before ", and" with a clause of its own after a clause: not a second verb of the same subject ("..., and
        // have since been rewarded") and not a list of -ing forms ("..., then waiting for ..."). The verb stands
        // before any subordinator: "..., and a second line of work that will stay" ends a list, and so does "..., or
        // any other date you choose".
        const rest = nx.tw.slice(1), sub = rest.findIndex((x) => HUNG_SUB.has(x));
        const joined = HUNG_CONJ.has(w) && !HUNG_AUX.has(w1) && !HUNG_PAST_ONLY.has(w1) && !isIng(w1) && !isWeakVerb(w1) &&
          hungJoinedClause(sub < 0 ? rest : rest.slice(0, sub)) && hungClause(hungTokens(headOf(i))) && hungHead(headOf(i), g.tw);
        if (verb || joined) push(s0 + g.start, s0 + g.end, k);
      }
      if (n === 1 && before !== null) {
        // A fragment after a full stop: it opens with a number and goes on with one word and then a preposition,
        // a subordinator or its end ("3 days past its date", "About 40 a month"). "Three people came" is a sentence.
        const frag = delink(body);
        if (colon || HUNG_TAIL_BAD_RE.test(frag)) continue;
        const first = frag.match(HUNG_TOKEN_RE)?.[0] ?? "";
        const tw = hungTokens(frag);
        if (tw.length < 3 || tw.length > 12 || first !== frag.slice(0, first.length)) continue;
        const op = hungOpener(tw);
        if (!op || !op.num || op.start >= tw.length) continue;
        const w = tw[op.start]!, next = tw[op.start + 1];
        if (HUNG_PREP.has(w) || HUNG_SUB.has(w) || HUNG_DET.has(w) || HUNG_PRON.has(w)) continue;
        if (next !== undefined && !HUNG_PREP.has(next) && !HUNG_SUB.has(next)) continue;
        if (!hungDescription(tw, op) || hungTokens(before).length < 4 || before.includes(":")) continue;
        out.push([s0, s0 + body.length, "measure"]);
      }
    }
  }
  return out.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
}

const hungOf = (kinds: readonly HungKind[]) => (text: string): Span[] =>
  hungSpans(text).filter((h) => kinds.includes(h[2])).map(([a, b]) => [a, b] as Span);

// True when the offset lies inside a code block or a table, where markup rules do not look.
export function inCodeOrTable(bl: readonly Block[], offset: number): boolean {
  return bl.some((b) => b.start <= offset && offset <= b.end && (b.kind === "code" || b.kind === "table"));
}

// Rules in lab/patterns.json that are not regular expressions: "detector" names one of these.
export const DETECTORS: Readonly<Record<string, (text: string) => Span[]>> = {
  "closing-no-new": closingNoNew, "wh-heading": whHeading,
  "hung-on": hungOf(["apposition", "measure"]), "hung-on-ing": hungOf(["ing", "past"]),
};
