// The gate around writing for one reader. The CLI judges nothing about the reader; it holds the writer to two files
// and to the text:
//   reader.md  the reader's image: one reader and how they come to the text, what they know, what they do not know
//              yet, the goal (something they do or decide, or what they came to find out, thing by thing), the aim of
//              the person who asked, what holds the reader, what is of no use to them, where the text stands and whether
//              it is read once from the top or looked up for the part that concerns the reader, and their questions,
//              each with what they need the answer for ("so that ..."), at most six in one part.
//              Once the facts are decided, "Main:", the short answer to the first question that the text opens
//              with, and then for each question its answer ("A1 ..."), which starts where Main stops, or, where the
//              answer is a piece of the story that holds the reader, a scene ("S1 ...") that the text tells.
//   facts.md   every number, name, code span, path and URL of the draft, plus the conditions the writer adds, each
//              decided "in" or "out", an out with a few words on why it is of no or almost no use to this reader.
//   done       passes when both are complete, every fact marked in is in the text, no fact marked out is, no fact is
//              in the text that is not on the list, the first paragraph holds the facts of Main, the text is not the
//              draft's sentences handed back, its words outside code and tables stay within one and a half times the
//              words of the answers and four times those of the scenes (never below Main, the answers and the scenes;
//              with scenes, never above the draft), and check finds no error-level finding. A text that is looked up needs a
//              heading, a list or a table to find one's place by. It prints the numbers, the facts in draft and
//              text, the shape, the openings, the sentences further down that hold only facts the first paragraph
//              gives, and the hand-back line.
import type { Report } from "./engine.ts";
import { anchors, hasToken, type Anchor } from "./facts.ts";
import { blocks, sentences } from "./structure.ts";
import { mask, WORD_RE } from "./text.ts";

const wordCount = (s: string) => s.match(WORD_RE)?.length ?? 0;
const norm = (s: string) => s.toLowerCase().replace(/[\s.,;:!?"'`()*_]+/g, " ").trim();

// ---------------------------------------------------------------- the reader card

// The reader's image. "Nothing" is an answer for the lines that may hold nothing ("open"); a line with a short answer
// of its own takes it as it is ("tell them").
export const CARD_FIELDS: readonly { name: string; hint: string; open?: boolean; short?: RegExp }[] = [
  { name: "Reader", hint: "(one person in their situation, not an audience, and how they come to the text)" },
  { name: "Knows", hint: "(what they already know and have done)" },
  { name: "Does not know", hint: "(what they lack to follow the text, not what it is there to tell them: a term, a system, a person or background the draft takes for granted; or: nothing)", open: true },
  { name: "Goal", hint: "(what they will do or decide once they have read it, or what they came to find out, thing by thing)" },
  { name: "Aim", hint: "(what the person who asked wants the text to do with this reader, from the request and the situation: tell them, and where the request says more, that too: win them to try something, get a yes, teach them to do it, a length they named; never made up: with nothing said, write: tell them)", short: /^(?:to[ \t]+)?tell[ \t]+[\p{L}'’-]+[.!]?$/iu },
  { name: "Holds", hint: '(what makes this reader go on where they could stop, named from the draft and the request: a story of the author\'s or a case, something of theirs at stake, an example from their own work, the author\'s voice; never a quality such as "engaging tone"; a reader who reads it anyway, as a team reads its status update or the engineer on call the incident summary, is held by nothing more: write: nothing more; a text that is its story, an essay or a memoir, opens the line with: the story itself: and names its pieces)', open: true },
  { name: "No use", hint: "(go through the draft for advice they did not ask for, reasons for what they are asked to do, what they can see for themselves, reassurance, anything said twice; name each one with a word of why, unless they came for it or Aim or Holds names it; or: nothing)", open: true },
  { name: "Use", hint: '(begin with "read once" if every reader reads every line from the top, or "looked up" if they look for the part that concerns them; then where the text will stand)' },
];
const NOTHING = /^nothing(?:[ \t]+more)?[.!]?$/i;
// The second fixed opening of Holds: a text that is its story ("the story itself: the amber light nobody looked at").
const STORY_ITSELF = /^the[ \t]+story[ \t]+itself\b/i;
const QUESTION_HINT = "(their first question, in their words, ending with what they need it for: so that I can ...)";
const PART_HINT = "(leave this line out unless six questions do not hold what this reader needs; then name the first part here, after it a colon and the task of the reader who comes to it if the text is looked up, give its questions, and open each further part with a Part: line of its own)";
const MIN_WORDS = 3;
const UNDERSTAND_GOAL = /^[^A-Za-z]*(?:[A-Za-z']+[ \t]+){0,3}understands?\b/i;
// The purpose of a question: "... so that I can decide", "... so I can plan".
const PURPOSE_RE = /\bso[ \t]+that\b|\bso[ \t]+(?:I|we|they|he|she|you)\b/i;
// The two uses of a text: the Use line begins with one of them; what follows is free.
const USE_RE = /^(read[ \t]+once|looked[ \t]+up)\b/i;
export type Use = "once" | "lookup";

const ANSWER_HINT = "(after Main: what this reader needs for the so that of Q1 that Main has not said, from the facts: a sentence that says what it is about, then short ones, 40 words at most)";
const MAIN_HINT = "(once facts.md is decided, before the answers: the short answer to Q1, the one thing this reader most needs, so that they know what they are reading; for a proposal, what is proposed with its main ground)";
const ANSWER_MAX = 40; // words of one answer
const MAIN_MAX = 30; // words of the main point
const MAX_QUESTIONS = 6; // in one part
const PAD = Math.max(...CARD_FIELDS.map((f) => f.name.length)) + 2;

export function cardTemplate(): string {
  return [
    ...CARD_FIELDS.map((f) => `${`${f.name}:`.padEnd(PAD)}${f.hint}`), "", `${"Part:".padEnd(PAD)}${PART_HINT}`, `Q1 ${QUESTION_HINT}`, "",
    `${"Main:".padEnd(PAD)}${MAIN_HINT}`, "", `A1 ${ANSWER_HINT}`, "",
  ].join("\n");
}

// The card: the reader's image, the use, the questions, under each question its answer, and the main point. The answers
// and the main point come after the facts, so their problems are kept apart: "facts --out" waits only for the rest.
// The questions may stand in parts, each opened by a "Part: <name>" line, numbered through; a card without one is one
// part with no name.
export type Part = { name: string | null; task?: string; questions: string[] };
// A question whose answer is a piece of the story that Holds names has a scene ("S2 ...") in place of an answer: what
// happens in it and what the reader gets from it. The text tells it from the draft, so it takes more words.
export type Card = {
  fields: Map<string, string>; questions: Map<string, string>; answers: Map<string, string>; scenes: Map<string, string>;
  story: boolean; use: Use | null; main: string | null; parts: Part[]; problems: string[]; answerProblems: string[];
};

export function readCard(text: string): Card {
  const fields = new Map<string, string>(), questions = new Map<string, string>(), answers = new Map<string, string>(), problems: string[] = [];
  const sceneLines = new Map<string, string>();
  const partOf = new Map<string, number>(), partNames: (string | null)[] = [null];
  let mainLine: string | null = null;
  for (const line of text.split("\n")) {
    const field = /^[ \t]*([A-Za-z][A-Za-z \t]*?)[ \t]*:[ \t]*(.*)$/.exec(line);
    const said = field ? field[1]!.toLowerCase().replace(/[ \t]+/g, " ") : "";
    const name = field && CARD_FIELDS.find((f) => f.name.toLowerCase() === said)?.name;
    if (field && name && !fields.has(name)) {
      fields.set(name, field[2]!.trim());
      continue;
    }
    if (field && said === "main" && mainLine === null) {
      mainLine = field[2]!.trim();
      continue;
    }
    if (field && said === "part") {
      const v = field[2]!.trim();
      if (v && !v.startsWith(PART_HINT.slice(0, 20))) {
        // The first part opens before any question: it takes the place of the part with no name.
        if (partNames.length === 1 && partNames[0] === null && !partOf.size) partNames[0] = v;
        else partNames.push(v);
      }
      continue;
    }
    const q = /^[ \t]*(Q[0-9]+)\b[ \t.:)]*(.*)$/.exec(line);
    if (q && !questions.has(q[1]!)) {
      questions.set(q[1]!, q[2]!.trim());
      partOf.set(q[1]!, partNames.length - 1);
    }
    const a = /^[ \t]*A([0-9]+)\b[ \t.:)]*(.*)$/.exec(line);
    if (a && !answers.has(`Q${a[1]}`)) answers.set(`Q${a[1]}`, a[2]!.trim());
    const s = /^[ \t]*S([0-9]+)\b[ \t.:)]*(.*)$/.exec(line);
    if (s && !sceneLines.has(`Q${s[1]}`)) sceneLines.set(`Q${s[1]}`, s[2]!.trim());
  }
  const seen = new Map<string, string>();
  for (const f of CARD_FIELDS) {
    const v = fields.get(f.name);
    if (v === undefined) problems.push(`${f.name}: missing`);
    else if (v === f.hint || v.startsWith(f.hint.slice(0, 20))) problems.push(`${f.name}: still the template text`);
    else if ((f.open && NOTHING.test(v)) || f.short?.test(v)) continue;
    else if (wordCount(v) < MIN_WORDS) problems.push(`${f.name}: say more than "${v}"${f.open ? ', or write "nothing" when that is true' : ""}`);
    else if (seen.has(norm(v))) problems.push(`${f.name}: the same as ${seen.get(norm(v))}`);
    else seen.set(norm(v), f.name);
  }
  const goal = fields.get("Goal");
  if (goal && UNDERSTAND_GOAL.test(goal)) problems.push("Goal: say what they do or decide once they have read it, or what they came to find out, thing by thing; understanding is not a goal");
  const useLine = fields.get("Use");
  const useWord = useLine === undefined ? null : USE_RE.exec(useLine);
  const use: Use | null = useWord ? (/^read/i.test(useWord[1]!) ? "once" : "lookup") : null;
  if (useLine !== undefined && !problems.some((p) => p.startsWith("Use:")) && !use) {
    problems.push('Use: begin the line with "read once" (every reader reads every line, once, from the top) or with "looked up" (a reader looks for the part that concerns them), then say where the text stands');
  }
  const qs = [...questions].filter(([, q]) => q !== QUESTION_HINT && !q.startsWith(QUESTION_HINT.slice(0, 20)) && wordCount(q) >= MIN_WORDS);
  if (!qs.length) problems.push("Q1: no question written in the reader's words");
  // "Part: Install: set up the laptop" names the part and the task of the reader who comes to it, in a text that is
  // looked up; in one read once a part has no task, and its name keeps its colon ("Part: 1999: the first shop").
  const parts: Part[] = partNames.map((full) => {
    const at = full === null || use !== "lookup" ? -1 : full.indexOf(":");
    return at < 0 ? { name: full, questions: [] } : { name: full!.slice(0, at).trim(), task: full!.slice(at + 1).trim(), questions: [] };
  });
  for (const [id] of qs) parts[partOf.get(id)!]!.questions.push(id);
  const inParts = partNames.some((n) => n !== null);
  parts.forEach((p, i) => {
    if (p.questions.length > MAX_QUESTIONS) {
      problems.push(inParts
        ? `${p.questions[MAX_QUESTIONS]}: more than ${MAX_QUESTIONS} questions in part ${p.name ?? i + 1}; keep the ${MAX_QUESTIONS} this reader would ask first, or open a new part with a "Part: <name>" line`
        : `${p.questions[MAX_QUESTIONS]}: more than ${MAX_QUESTIONS} questions; keep the ${MAX_QUESTIONS} this reader would ask first, or, when they need more of a long text, put the questions in parts, each opened by a "Part: <name>" line`);
    }
    if (inParts && !p.questions.length && qs.length) problems.push(`Part: ${p.name ?? i + 1} has no question; give it its questions, or take the line out`);
  });
  for (const [id, q] of qs) {
    if (!PURPOSE_RE.test(q)) problems.push(`${id}: say what they need the answer for ("so that I can ..."), or leave the question out`);
    if (seen.has(norm(q))) problems.push(`${id}: the same as ${seen.get(norm(q))}`);
    else seen.set(norm(q), id);
  }
  const answerProblems: string[] = [];
  // The main point, written once the facts are decided and before the answers: the short answer to the first question.
  let main: string | null = null;
  const mainWords = mainLine === null ? 0 : wordCount(mainLine);
  if (mainLine === null || mainLine.startsWith(MAIN_HINT.slice(0, 20)) || !mainWords) {
    answerProblems.push('Main: missing; before the answers, write "Main: ...": the short answer to Q1, the one thing this reader most needs, so that they know what they are reading; for a proposal, what is proposed with its main ground');
  } else if (mainWords > MAIN_MAX) answerProblems.push(`Main: ${mainWords} words; say in ${MAIN_MAX} words or fewer the one thing this reader most needs, and leave the rest to the answers`);
  else main = mainLine;
  // Each answer starts where Main stops. A scene stands in place of an answer only in a text that is its story, which
  // the card declares by opening Holds with "the story itself" and naming its pieces. A story that serves something
  // else (a pitch, a launch post) is carried by an answer.
  const given = new Map<string, string>(), scenes = new Map<string, string>();
  const story = STORY_ITSELF.test(fields.get("Holds") ?? "");
  for (const [index, [id]] of qs.entries()) {
    const n = id.slice(1);
    const s = sceneLines.get(id);
    if (s !== undefined && wordCount(s)) {
      if (answers.has(id) && wordCount(answers.get(id)!)) answerProblems.push(`S${n}: ${id} has both A${n} and S${n}; keep the answer, or the scene when it is a piece of the story that Holds names`);
      else if (!story) answerProblems.push(`S${n}: a scene, but Holds does not open with "the story itself": a story that serves something else, as in a pitch or a launch post, is carried by an answer; write "A${n} ..."`);
      else if (wordCount(s) > ANSWER_MAX) answerProblems.push(`S${n}: ${wordCount(s)} words; say in ${ANSWER_MAX} words or fewer what happens in the scene and what the reader gets from it`);
      else scenes.set(id, s);
      continue;
    }
    const a = answers.get(id);
    const w = a === undefined ? 0 : wordCount(a);
    const none = a === undefined || a.startsWith(ANSWER_HINT.slice(0, 20)) || !w;
    // Main is the short answer to the first question; where it is the whole answer, Q1 needs no line of its own.
    if (none && index === 0 && main !== null) continue;
    if (none) {
      answerProblems.push(`A${n}: no answer to ${id}; write "A${n} ..." for it: what this reader needs for its "so that" that Main has not said, from the facts: a sentence that says what it is about, then short ones, ${ANSWER_MAX} words at most${story ? `; or, where the answer is a piece of the story that Holds names, "S${n} ...": what happens in that scene and what the reader gets from it` : ""}`);
    } else if (w > ANSWER_MAX) answerProblems.push(`A${n}: ${w} words; say in ${ANSWER_MAX} words or fewer what this reader needs for the "so that" of ${id}`);
    else given.set(id, a);
  }
  return { fields, questions: new Map(qs), answers: given, scenes, story, use, main, parts: parts.filter((p) => p.questions.length || p.name !== null), problems, answerProblems };
}

// ---------------------------------------------------------------- the facts

const KINDS = ["number", "code", "url", "path", "hash", "name", "condition"] as const;
type Kind = (typeof KINDS)[number];
export type FactLine = { mark: "in" | "out" | "?"; q: string; kind: Kind; fact: string; why: string; line: number; context: boolean; piped: boolean };

// How a fact is written on the list: a fenced block by its first line of code, anything else as written.
export function showFact(a: Anchor): string {
  if (a.kind !== "code" || !/^(?:```|~~~)/.test(a.text)) return a.text;
  const first = a.text.split("\n").slice(1).find((l) => l.trim() && !/^[ \t]*(?:```|~~~)/.test(l));
  return `code block: ${first?.trim() ?? ""}`;
}

// One fact that the anchors would split: a clock time with its zone ("06:00 UTC"), a date ("2026-03-01"), a key
// combination ("Ctrl+C"), a number with a unit in capitals ("250 GB", not "429 Too"), and a name joined to a digit or
// by a hyphen ("SHA-256", "INC-2291", "S3").
const COMPOUND_RE = new RegExp(
  "(?<![\\p{L}\\p{N}_.:/-])(?:" + [
    "[0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?(?:[ \\t]?[AaPp]\\.?[Mm]\\.?(?![\\p{L}]))?(?:[ \\t]+[A-Z]{2,4}(?![\\p{L}\\p{N}_]))?",
    "[0-9]{4}-[0-9]{2}-[0-9]{2}",
    "\\p{Lu}[\\p{L}]*(?:\\+[\\p{L}\\p{N}]+)+",
    "[0-9]+(?:[.,][0-9]+)*[ \\t]?[A-Z]{1,3}(?![a-z])",
    "[A-Za-z][A-Za-z0-9]*-[A-Za-z0-9]*[0-9][A-Za-z0-9]*",
    "[A-Z][A-Za-z]*-[A-Z][A-Za-z0-9]*",
    "[A-Z][A-Za-z]*[0-9][A-Za-z0-9]*",
  ].join("|") + ")(?![\\p{L}\\p{N}_])",
  "gu",
);
// Capitalized words in a row ("Too Many Requests", "Google Cloud Storage") are one name, not one per word.
const RUN_RE = /(?<![\p{L}\p{N}_])\p{Lu}[\p{L}'\u2019]*(?:[ \t]+\p{Lu}[\p{L}'\u2019]*)+(?![\p{L}\p{N}_])/gu;
// Markup that is not content, blanked before looking at where a sentence starts.
const MARKUP_RE = /^[ \t]*(?:[-*+\u2022]|\d+[.)]|#{1,6})[ \t]+|\*\*|__|(?<![\p{L}\p{N}])[*_](?=\S)|(?<=\S)[*_](?![\p{L}\p{N}])/gmu;

const blankOut = (s: string, at: number, len: number) => s.slice(0, at) + " ".repeat(len) + s.slice(at + len);

function startsSentence(text: string, at: number): boolean {
  let i = at - 1;
  while (i >= 0 && ` \t"'\u00ab\u201c([`.includes(text[i]!)) i--;
  return i < 0 || ".!?:;|\n".includes(text[i]!);
}

// Whether the text writes a word, capitalized as given, somewhere other than at the start of a sentence.
function midSentence(text: string, word: string): boolean {
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const m of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])`, "gu"))) if (!startsSentence(text, m.index)) return true;
  return false;
}

// Whether a lower-case word is one people write as an ordinary word: the language pack's common words, when there is one.
export type Common = (word: string) => boolean;

function compounds(text: string): { list: Anchor[]; rest: string } {
  const plain = mask(text).replace(MARKUP_RE, (m) => " ".repeat(m.length));
  const list: Anchor[] = [];
  let rest = text, seen = plain;
  for (const m of plain.matchAll(COMPOUND_RE)) {
    const t = m[0];
    // "In 2021 I was": the pronoun is no unit.
    if (/[ \t]I$/.test(t)) continue;
    list.push({ kind: /^[0-9]/.test(t) ? "number" : "name", key: `c:${t.replace(/[ \t]+/g, " ")}`, text: t });
    rest = blankOut(rest, m.index, t.length);
    seen = blankOut(seen, m.index, t.length);
  }
  for (const m of seen.matchAll(RUN_RE)) {
    let at = m.index;
    // The pronoun "I" is no part of a name ("One evening in March I counted").
    let t = m[0].replace(/(?:[ \t]+I(?:['’]\p{L}+)?)+$/u, "");
    // A run that opens a sentence or a table cell loses its first word only when the text also writes that word in lower
    // case ("The Enterprise Plan"). The pack is no test here: it knows first names as words, and "Samuel Okafor" must
    // stay whole. So does a run whose first word the text writes capitalized inside a sentence.
    const first = /^\S+/.exec(t)![0];
    if (startsSentence(seen, at) && !midSentence(seen, first) && hasToken(text, first.toLowerCase())) {
      const skip = t.slice(first.length).search(/\S/) + first.length;
      at += skip;
      t = t.slice(skip);
    }
    if (!/[ \t]/.test(t)) {
      // One word left after an ordinary first word ("Follow Up"): when the text also writes it in lower case it is
      // title case, not a name. Otherwise it stays to be read as a name ("Marco Silva" keeps "Silva").
      if (t !== m[0] && hasToken(text, t.toLowerCase())) rest = blankOut(rest, at, t.length);
      continue;
    }
    list.push({ kind: "name", key: `c:${t.replace(/[ \t]+/g, " ")}`, text: text.slice(at, at + t.length) });
    rest = blankOut(rest, at, t.length);
  }
  return { list, rest };
}

const ABBREVIATION = /^([A-Z]{2,5})s?$/;
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9]*-[A-Za-z0-9]*[0-9]/;
const LABEL_LINE = /^[ \t]*(?:[-*+][ \t]+)?(?:\*\*)?\p{Lu}[\p{L} ]{0,30}?(?:\*\*)?:(?:\*\*)?[ \t]+(\S.*?)[ \t]*$/u;
const LABEL_MAX_WORDS = 8;
function commonAbbreviation(w: string, common?: Common): boolean {
  const abbr = ABBREVIATION.exec(w);
  return abbr !== null && common !== undefined && common(abbr[1]!.toLowerCase());
}

// The facts of a text, once each. Names that occur only in headings are words of a title, not facts, and an
// abbreviation that people write as an ordinary word ("PR", "API", "URL") is not a fact either.
export function draftFacts(text: string, common?: Common, keepAbbreviations = false): Anchor[] {
  // A "Label: value" line ("Owner: Dana Whitfield") reads as a heading but is not one: its names are listed, and so is
  // a single capitalized word that opens its value, unless the text also writes it in lower case.
  const labels: string[] = [], labelNames: Anchor[] = [];
  for (const line of mask(text).split("\n")) {
    const m = LABEL_LINE.exec(line);
    if (!m || /[.!?]$/.test(m[1]!) || wordCount(m[1]!) > LABEL_MAX_WORDS) continue;
    labels.push(line);
    const w = /^\p{Lu}[\p{L}'\u2019]*(?=$|[ \t,;])(?![ \t]+\p{Lu})/u.exec(m[1]!);
    if (w && w[0].length > 1 && !hasToken(text, w[0].toLowerCase())) labelNames.push({ kind: "name", key: w[0], text: w[0] });
  }
  const bodyOnly = [...blocks(text).filter((b) => b.kind !== "heading").map((b) => text.slice(b.start, b.end)), ...labels].join("\n");
  const seen = new Set<string>();
  const out: Anchor[] = [];
  const c = compounds(text);
  const found = [...c.list, ...anchors(c.rest), ...labelNames];
  // A path or a link is one fact: the words it is made of ("README" of lab/README.md) are not listed again as names.
  const parts = new Set(found.filter((a) => a.kind === "path" || a.kind === "url").flatMap((a) => a.text.split(/[^\p{L}\p{N}]+/u)));
  for (const a of found) {
    const k = `${a.kind}\u0000${a.key}`;
    if (seen.has(k)) continue;
    if (a.kind === "name" && parts.has(a.text)) continue;
    // A token of letters, a hyphen and digits ("BILL-2291") is an identifier and is listed wherever it stands, also on a
    // line of its own that reads as a heading ("Ticket: BILL-2291").
    if (a.kind === "name" && !IDENTIFIER.test(a.text) && !hasToken(bodyOnly, a.text)) continue;
    if (a.kind === "name" && !keepAbbreviations && commonAbbreviation(a.text, common)) continue;
    seen.add(k);
    out.push(a);
  }
  return out;
}

// A few words on either side of a fact's first occurrence, so that it can be decided without the draft.
function context(text: string, a: Anchor): string {
  if (a.kind === "code" && /^(?:```|~~~)/.test(a.text)) return "";
  const flat = text.replace(/\s+/g, " ");
  const esc = showFact(a).replace(/\s+/g, " ").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])`, "u").exec(flat);
  if (!m) return "";
  const at = m.index;
  const before = flat.slice(0, at).split(" ").slice(-4).join(" ");
  const after = flat.slice(at + showFact(a).length).split(" ").slice(0, 5).join(" ");
  // A bar in the words (a table row) becomes "/", so that the first "|" of a line is always the start of its reason.
  return `${before}[${showFact(a)}]${after}`.trim().replace(/\|/g, "/");
}

const LINE_RE = new RegExp(`^(in|out|\\?)(?:[ \\t]+(Q[0-9]+))?[ \\t]+(${KINDS.join("|")})[ \\t]+(.+?)(?:[ \\t]+\\|[ \\t]*(.*))?$`);
export const LINE_FORMS = 'write it as "in Q2 number 1.4 GB" or "out number 14 | <why this reader does nothing with it>"';
export const FACTS_HELP = [
  "# Decide every line: in, with the question it answers, when this reader would do or decide something",
  "# differently, now or when something goes wrong, if the fact were different or missing; when they will open,",
  "# copy, type or run it while they act on the text; or when a text of this kind gives it to its reader as the",
  "# record (what happened, when and who did it; each change of a release; who owns a follow-up and by when; who",
  "# is thanked). Otherwise out, with why it is of no or almost no use to this reader: a kind on the card's No use",
  "# line, an internal name they will never look up (\"they can find it elsewhere\" is no reason). Like these:",
  "#   in Q2 number 1.4 GB",
  "#   out number 14 | she cleaned up those duplicates herself",
  "#   in Q3 condition only when the flag is on",
  "#   out name PR | not a fact: only the word in \"This PR\"",
  "# Add a line only for a condition the draft states: a limit, an exception or an order (\"only when\", \"unless\",",
  "# \"not before\"), decided the same way. Reasons, remarks, reassurances and what the reader can work out for",
  "# themselves are not facts. Leave the words after \"<-\": they let someone who has not seen the draft read the list.",
  "# When every line is decided, write the answers on reader.md from this file. From then on open the draft only to",
  "# copy a code block, to check a statement or to tell a scene, never to carry its sentences over.",
];

// A line read without its "<-" words. The reason of an out line is what follows the first "|" of the line, before or
// after the "<-" words. "facts --out" writes those words without a bar; when they still hold more than one (an old
// list, with a table row in them), the line is "piped": its reason cannot be told from the row.
function splitLine(raw: string): { main: string; piped: boolean } {
  const at = raw.search(/[ \t]+<-/);
  if (at < 0) return { main: raw.trim(), piped: false };
  const main = raw.slice(0, at).trim();
  if (main.includes("|")) return { main, piped: false };
  const ctx = raw.slice(at).replace(/^[ \t]+<-/, "");
  const bars = ctx.split("|").length - 1;
  if (bars > 1) return { main, piped: true };
  return { main: bars === 1 ? `${main} | ${ctx.slice(ctx.indexOf("|") + 1).trim()}` : main, piped: false };
}
const stripContext = (raw: string) => splitLine(raw).main;

// Lines that start like a decision but cannot be read.
export function unreadable(content: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  content.split("\n").forEach((raw, i) => {
    const line = stripContext(raw);
    if (/^(?:in|out|\?)(?:[ \t]|$)/.test(line) && !LINE_RE.test(line)) out.push({ line: i + 1, text: line });
  });
  return out;
}

export function parseFacts(content: string): FactLine[] {
  const out: FactLine[] = [];
  content.split("\n").forEach((raw, i) => {
    const { main, piped } = splitLine(raw);
    const m = LINE_RE.exec(main);
    if (m) out.push({ mark: m[1] as FactLine["mark"], q: m[2] ?? "", kind: m[3] as Kind, fact: m[4]!.trim(), why: (m[5] ?? "").trim(), line: i + 1, context: /[ \t]<-/.test(raw), piped });
  });
  return out;
}

// Writes the list of the draft's facts, keeping every line already there (decisions and conditions). A decided line
// that lost its "<-" words gets them back.
export function factsFile(draft: string, file: string, previous?: string, common?: Common): { content: string; added: number; open: number } {
  const old = previous ? parseFacts(previous) : [];
  const facts = draftFacts(draft, common);
  // Decided lines and the writer's own lines stay; undecided lines of the draft's facts are written afresh.
  // A decided line is written again as decision, reason, then fresh "<-" words. From a piped line the reason is taken
  // as what follows its last bar, since a table row ends with one.
  // Each line goes under the heading of the draft where its fact first stands (-1: before the first heading); a line
  // of the writer's own stays with the line before it.
  const sections = draftSections(draft);
  let last = -1;
  const kept: { line: string; sec: number; at: number }[] = previous ? previous.split("\n").flatMap((l) => {
    const { main, piped } = splitLine(l);
    const m = LINE_RE.exec(main);
    if (m === null || (m[1] === "?" && m[3] !== "condition")) return [];
    const a = facts.find((x) => x.kind === m[3] && showFact(x) === m[4]!.trim());
    if (a) last = sections.of(firstAt(draft, a));
    const c = a ? context(draft, a) : "";
    if (!c && !piped) return [{ line: l, sec: last, at: 0 }];
    const why = piped ? l.slice(l.lastIndexOf("|") + 1).trim() : (m[5] ?? "").trim();
    const head = main.replace(/[ \t]+\|.*$/, "");
    return [{ line: `${head}${why ? ` | ${why}` : ""}${c ? `   <- ${c}` : ""}`, sec: last, at: 0 }];
  }) : [];
  const fresh: typeof kept = [];
  for (const a of facts) {
    if (old.some((o) => o.mark !== "?" && o.kind === a.kind && o.fact === showFact(a))) continue;
    const c = context(draft, a);
    const at = firstAt(draft, a);
    fresh.push({ line: `? ${a.kind.padEnd(9)} ${showFact(a)}${c ? `   <- ${c}` : ""}`, sec: sections.of(at), at });
  }
  const lines = [`# Facts of ${file}`, ...FACTS_HELP, ""];
  const all = [...kept, ...fresh];
  // A long draft is decided section by section: with lines under more than one heading, they are grouped under the
  // draft's headings, in order.
  if (new Set(all.map((x) => x.sec)).size > 1) {
    for (let s = -1; s < sections.names.length; s++) {
      const here = [...kept.filter((x) => x.sec === s), ...fresh.filter((x) => x.sec === s).sort((x, y) => x.at - y.at)];
      if (!here.length) continue;
      if (s >= 0) lines.push(`## ${sections.names[s]}`);
      lines.push(...here.map((x) => x.line), "");
    }
    if (lines.at(-1) === "") lines.pop();
  } else lines.push(...all.map((x) => x.line));
  const open = parseFacts(lines.join("\n")).filter((f) => f.mark === "?").length;
  return { content: `${lines.join("\n")}\n`, added: fresh.length, open };
}

// The "#" headings of a draft below its title, and the section a place in the draft belongs to.
function draftSections(draft: string): { names: string[]; of: (at: number) => number } {
  const bl = blocks(draft);
  const hs = bl.filter((b, i) => b.kind === "heading" && /^[ \t]*#{1,6}[ \t]/.test(draft.slice(b.start, b.end)) && !(i === 0 && bl.length > 1));
  return {
    names: hs.map((b) => draft.slice(b.start, b.end).trim().replace(/^#{1,6}[ \t]+/, "").replace(/[ \t]+#+$/, "")),
    of: (at) => {
      let s = -1;
      hs.forEach((b, i) => {
        if (b.start <= at) s = i;
      });
      return s;
    },
  };
}

// Where a fact first stands in the draft.
function firstAt(draft: string, a: Anchor): number {
  if (a.kind === "code" && /^(?:```|~~~)/.test(a.text)) return Math.max(0, draft.indexOf(a.text));
  const esc = a.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const m = new RegExp(`(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])`, "u").exec(draft);
  return m ? m.index : Math.max(0, draft.indexOf(a.text));
}

// The key of a listed fact, as diff compares it. Claims and conditions have none: the CLI cannot see them.
function keyOf(f: FactLine, draftAnchors: readonly Anchor[]): string | null {
  if (f.kind === "condition") return null;
  const fromDraft = draftAnchors.find((a) => a.kind === f.kind && showFact(a) === f.fact);
  if (fromDraft) return `${f.kind}\u0000${fromDraft.key}`;
  const a = anchors(f.fact).find((x) => x.kind === f.kind);
  return a ? `${f.kind}\u0000${a.key}` : null;
}

// The code blocks of a text, each with its spaces folded; the last text asked for is kept, since done asks for one text
// many times.
let codeOf: { text: string; code: string[] } = { text: "", code: [] };
function codeBlocks(text: string): string[] {
  if (codeOf.text !== text) codeOf = { text, code: blocks(text).filter((b) => b.kind === "code").map((b) => text.slice(b.start, b.end).replace(/\s+/g, " ")) };
  return codeOf.code;
}

// Whether a listed fact stands in a text. With inCode, a code span counts also where it stands in a code block of the
// text: a command kept in the block the reader copies is kept.
function present(text: string, textKeys: ReadonlySet<string>, f: FactLine, key: string, inCode = false): boolean {
  if (textKeys.has(key)) return true;
  if (f.fact.startsWith("code block: ")) return false;
  if (hasToken(text.replace(/[ \t]+/g, " "), f.fact.replace(/[ \t]+/g, " "))) return true;
  const span = /^`([^`]+)`$/.exec(f.fact.trim());
  return inCode && f.kind === "code" && span !== null && codeBlocks(text).some((c) => c.includes(span[1]!.replace(/\s+/g, " ").trim()));
}

// ---------------------------------------------------------------- the draft handed back

export type Copied = { sentence: string; words: number; same: boolean };
const COPY_MIN_WORDS = 6; // shorter sentences match by chance ("Then upgrade.")
const COPY_SIMILAR = 0.7; // longest common run of words, as a share of the longer of the two sentences

function proseSentences(text: string): string[] {
  const out: string[] = [];
  for (const b of blocks(text)) for (const [s, e] of sentences(text, b)) out.push(text.slice(s, e).replace(/\s+/g, " ").trim());
  return out;
}

const terms = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

// Length of the longest common subsequence of two word lists.
function lcs(a: readonly string[], b: readonly string[]): number {
  let prev = new Array<number>(b.length + 1).fill(0);
  for (const x of a) {
    const cur = [0];
    for (let j = 1; j <= b.length; j++) cur.push(x === b[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, cur[j - 1]!));
    prev = cur;
  }
  return prev[b.length]!;
}

// The share of the words of the text, outside code blocks, that stand in a run of COPY_RUN or more words in a row that
// the draft has too, in the same order. Punctuation does not count, so joining sentences with a semicolon or splitting
// them does not change it, and a word changed here and there leaves the runs around it.
const COPY_RUN = COPY_MIN_WORDS; // shorter runs match by chance
function proseTerms(text: string): string[][] {
  return blocks(text).filter((b) => b.kind !== "code" && b.kind !== "table").map((b) => (mask(text.slice(b.start, b.end)).toLowerCase().match(WORD_RE) ?? []));
}
// It returns the number of such words; done divides it by the words of the text as check counts them.
export function copiedWords(text: string, draft: string): number {
  const grams = new Set<string>();
  for (const t of proseTerms(draft)) for (let i = 0; i + COPY_RUN <= t.length; i++) grams.add(t.slice(i, i + COPY_RUN).join(" "));
  let copied = 0;
  for (const t of proseTerms(text)) {
    const mark = new Array<boolean>(t.length).fill(false);
    for (let i = 0; i + COPY_RUN <= t.length; i++) if (grams.has(t.slice(i, i + COPY_RUN).join(" "))) mark.fill(true, i, i + COPY_RUN);
    copied += mark.filter(Boolean).length;
  }
  return copied;
}

// Sentences of the text that are the draft's, word for word or with a few words changed.
export function copiedSentences(text: string, draft: string): Copied[] {
  const ds = proseSentences(draft).map((s) => ({ key: norm(s), t: terms(s) }));
  const out: Copied[] = [];
  for (const s of proseSentences(text)) {
    const words = wordCount(mask(s));
    if (words < COPY_MIN_WORDS) continue;
    const t = terms(s);
    const same = ds.some((d) => d.key === norm(s));
    if (same || ds.some((d) => lcs(t, d.t) / Math.max(t.length, d.t.length) >= COPY_SIMILAR)) out.push({ sentence: s, words, same });
  }
  return out;
}

// ---------------------------------------------------------------- done

// again: sentences below the first paragraph whose listed facts the first paragraph already holds.
// parts: for a card in parts, one line per part with the words of its answers and of its section.
export type Gate = { problems: string[]; notes: string[]; numbers: string; shape: string; openings: string[]; again: string[]; parts: string[]; handBack: string };

// Words of prose before the first fact marked in.
function wordsBeforeFirst(text: string, inKeys: ReadonlySet<string>, inTexts: readonly string[]): number | null {
  let before = 0;
  for (const b of blocks(text)) {
    if (b.kind === "code") {
      const raw = text.slice(b.start, b.end);
      if (anchors(raw).some((a) => inKeys.has(`${a.kind}\u0000${a.key}`))) return before;
      if (inTexts.some((n) => /^`[^`]+`$/.test(n) && raw.includes(n.slice(1, -1)))) return before;
      continue;
    }
    const spans: [number, number][] = b.kind === "para" || b.kind === "item" || b.kind === "quote" ? sentences(text, b) : [[b.start, b.end]];
    for (const [s, e] of spans) {
      const raw = text.slice(s, e);
      const hits = anchors(raw).filter((a) => inKeys.has(`${a.kind}\u0000${a.key}`)).map((a) => raw.indexOf(a.text));
      for (const n of inTexts) if (hasToken(raw, n)) hits.push(raw.indexOf(n));
      const at = Math.min(...hits.filter((i) => i >= 0));
      if (Number.isFinite(at)) return before + wordCount(mask(raw).slice(0, at));
      if (b.kind !== "heading") before += wordCount(mask(raw));
    }
  }
  return null;
}

// Sections (the blocks under one heading) that hold a single sentence and nothing else.
export function shortSections(text: string): string[] {
  const bl = blocks(text);
  if (bl.filter((b) => b.kind === "heading").length < 2) return [];
  const out: string[] = [];
  let heading: string | null = null, count = 0, other = false;
  const close = () => {
    if (heading !== null && count === 1 && !other) out.push(heading);
  };
  for (const b of bl) {
    if (b.kind === "heading") {
      close();
      heading = text.slice(b.start, b.end).replace(/^[#\s*]+|[*\s]+$/g, "");
      count = 0;
      other = false;
    } else if (b.kind === "para" || b.kind === "quote") count += sentences(text, b).length;
    else other = true;
  }
  close();
  return out.length ? [`${out.length} sections hold a single sentence (${out.join("; ")}): a heading stands over something a reader looks for and that takes more than a sentence`] : [];
}

// The first sentence of every paragraph, and every heading below the title, in order: what someone who reads only the
// first sentence of each paragraph gets. A byline between the title and the opening is neither, and is left out.
export function openings(text: string): string[] {
  const bl = blocks(text);
  const opening = openingIndex(text);
  const out: string[] = [];
  bl.forEach((b, i) => {
    if (i > 0 && i < opening && (b.kind === "heading" || b.kind === "para") && !/^[ \t]*#/.test(text.slice(b.start, b.end))) return;
    if (b.kind === "heading") {
      if (i > 0) out.push(text.slice(b.start, b.end).trim());
    } else if (b.kind === "para" || b.kind === "quote") {
      const first = sentences(text, b)[0];
      if (first) out.push(text.slice(first[0], first[1]).replace(/\s+/g, " ").trim());
    }
  });
  return out;
}

const BYLINE_MAX = 20; // words of one line of a byline or a date line

// One line of a byline, a date line or a "Label: value" line, by its shape alone: short, and either it does not end the
// way a sentence or a lead-in does (. ! ? or :, markup and closing quotes or brackets aside), or it starts with a label
// of one to three words and a colon, or it is a line of names and dates (more than four words in five start with a
// capital letter or a digit).
function bylineLine(line: string): boolean {
  const words = mask(line).match(WORD_RE) ?? [];
  if (!words.length || words.length > BYLINE_MAX) return false;
  const t = line.trim();
  if (!/[.!?:][*_"')\]”’]*$/.test(t)) return true;
  if (/^[*_]*\p{Lu}[\p{L}'-]*(?:[ \t]+[\p{L}'-]+){0,2}[*_]*[ \t]*:[*_]*[ \t]+\S/u.test(t)) return true;
  return words.filter((w) => /^[\p{Lu}\p{N}]/u.test(w)).length * 5 > words.length * 4;
}

const bylineShaped = (raw: string) => raw.split("\n").filter((l) => l.trim()).every(bylineLine);

// The opening of a text: its first paragraph of running text, after the title and any byline paragraphs before it.
// at is its place among the blocks of the text, from the place of the first paragraph (the first byline, if any);
// both are -1 when the text has no paragraph.
function openingAt(text: string): { from: number; at: number } {
  const bl = blocks(text);
  const paras = bl.map((b, i) => ({ b, i })).filter(({ b }) => b.kind === "para" || b.kind === "quote" || b.kind === "item");
  if (!paras.length) return { from: -1, at: -1 };
  let at = 0;
  while (at + 1 < paras.length && paras[at]!.b.kind === "para" && bylineShaped(text.slice(paras[at]!.b.start, paras[at]!.b.end))) at++;
  return { from: paras[0]!.i, at: paras[at]!.i };
}

const openingIndex = (text: string) => openingAt(text).at;

export function openingParagraph(text: string): string {
  const b = blocks(text)[openingIndex(text)];
  return b ? text.slice(b.start, b.end) : "";
}

// The top of a text for the check of Main: the opening and any byline lines above it, so that a first paragraph that
// only looks like a byline ("Note: ...") still counts as before.
function openingTop(text: string): string {
  const bl = blocks(text);
  const { from, at } = openingAt(text);
  return at < 0 ? "" : text.slice(bl[from]!.start, bl[at]!.end);
}

// Sentences of running text below the first paragraph whose listed facts all stand in the first paragraph already: they
// may say again what the opening said. A sentence with no listed fact is left alone.
export function saidAgain(text: string, facts: readonly { f: FactLine; k: string }[]): string[] {
  const bl = blocks(text);
  const at = openingIndex(text);
  if (at < 0) return [];
  const opening = text.slice(bl[at]!.start, bl[at]!.end);
  const openKeys = new Set(anchors(opening).map((a) => `${a.kind}\u0000${a.key}`));
  const usable = facts.filter(({ f }) => f.kind !== "condition" && !f.fact.startsWith("code block: "));
  const out: string[] = [];
  // Running text only: a list or a table keeps every item, also one the opening has named, and a heading is a name.
  for (const b of bl.slice(at + 1)) {
    if (b.kind !== "para" && b.kind !== "quote") continue;
    for (const [s, e] of sentences(text, b)) {
      const sentence = text.slice(s, e);
      const keys = new Set(anchors(sentence).map((a) => `${a.kind}\u0000${a.key}`));
      const held = usable.filter(({ f, k }) => present(sentence, keys, f, k));
      if (held.length && held.every(({ f, k }) => present(opening, openKeys, f, k))) out.push(sentence.replace(/\s+/g, " ").trim());
    }
  }
  return out;
}

// The shape of a text: what a reader who looks things up finds their place by.
// A heading that opens the text is its title; headings counts the ones below it.
// longest is the words of its longest sentence in a paragraph, a list item or a quote.
export type Shape = { title: boolean; paragraphs: number; headings: number; items: number; tables: number; code: number; longest: number };

export function shapeOf(text: string): Shape {
  const bl = blocks(text);
  const shape: Shape = { title: bl[0]?.kind === "heading", paragraphs: 0, headings: 0, items: 0, tables: 0, code: 0, longest: 0 };
  for (const b of shape.title ? bl.slice(1) : bl) {
    if (b.kind === "para" || b.kind === "quote") shape.paragraphs++;
    else if (b.kind === "heading") shape.headings++;
    else if (b.kind === "item") shape.items++;
    else if (b.kind === "table") shape.tables++;
    else if (b.kind === "code") shape.code++;
    if (b.kind === "para" || b.kind === "quote" || b.kind === "item") {
      for (const [s, e] of sentences(text, b)) shape.longest = Math.max(shape.longest, wordCount(mask(text.slice(s, e))));
    }
  }
  return shape;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export function showShape(s: Shape): string {
  return [
    s.title ? "a title" : "no title", plural(s.paragraphs, "paragraph", "paragraphs"), `${plural(s.headings, "heading", "headings")} below the title`, plural(s.items, "list item", "list items"),
    s.tables ? plural(s.tables, "table", "tables") : "", s.code ? plural(s.code, "code block", "code blocks") : "",
    s.longest ? `longest sentence ${plural(s.longest, "word", "words")}` : "",
  ].filter(Boolean).join(", ");
}

const LOOKUP_PLAIN = 120; // words outside code above which a text that is looked up needs a heading, a list or a table

// The hand-back note names a fact when it holds it as written; a condition when it holds one of its longer words.
function named(note: string, f: FactLine): boolean {
  if (f.kind === "condition") {
    const words = (f.fact.toLowerCase().match(WORD_RE) ?? []).filter((w) => w.length >= 5);
    return !words.length || words.some((w) => note.toLowerCase().includes(w));
  }
  const shown = f.fact.replace(/^code block: /, "").replace(/[ \t]+/g, " ");
  return hasToken(note.replace(/[ \t]+/g, " "), shown);
}

// An out whose reason starts so is a word the list took for a fact; the note need not name it.
const NOT_A_FACT = /^not a fact\b/i;
// "Not a fact" is for a word taken for a name ("PR" in "This PR"); a number, code, path or URL is a fact whatever the reason says.
const notAFact = (f: FactLine) => f.kind === "name" && NOT_A_FACT.test(f.why);
const CLAIM_LINE = /^(?:in|out|\?)(?:[ \t]+Q[0-9]+)?[ \t]+claim\b/;
const BUDGET = 1.5; // words of the text outside code blocks and tables, as a multiple of the words of the answers
const FACT_WORDS = 10; // words a text that is looked up may add for each fact marked in that no answer holds
const SCENE_BUDGET = 4; // words of the text for each word of a scene line on the card
// A text this close under its limit (10 words, or 2% of a long limit) gets a note: was it written to the count?
const AT_LIMIT = 10;
const AT_LIMIT_SHARE = 0.02;

// Whether a line of the card (Main, an answer) holds a listed fact, with or without the backticks of a code span.
const said = (text: string, f: FactLine) => [f.fact, f.fact.replace(/^`|`$/g, "")].some((x) => hasToken(text.replace(/[ \t]+/g, " "), x.replace(/[ \t]+/g, " ")));

// Words of the text outside code blocks and tables.
function proseWords(text: string): number {
  return blocks(text).filter((b) => b.kind !== "code" && b.kind !== "table").reduce((n, b) => n + wordCount(mask(text.slice(b.start, b.end))), 0);
}
// A text with this share of its words in runs of the draft is the draft handed back. Honest texts told in the author's
// words reach 80% (a launch post told in the author's sentences, a story with its scenes at 70%); a draft handed back
// with its sentences joined by semicolons has 96%.
const COPY_REFUSE = 0.9;

export type Inputs = {
  text: string; report: Report; card: string | null; cardFile: string; facts: string | null; factsFile: string; draft?: string;
  note?: { content: string | null; file: string };
  common?: Common;
};

export function gate(o: Inputs): Gate {
  const problems: string[] = [], notes: string[] = [];
  const card = o.card === null ? null : readCard(o.card);
  if (!card) problems.push(`${o.cardFile} is missing: run "writehuman reader ${o.cardFile}" and fill it in`);
  else for (const p of [...card.problems, ...card.answerProblems]) problems.push(`${o.cardFile}: ${p}`);

  const list = o.facts === null ? null : parseFacts(o.facts);
  const draftAnchors = o.draft === undefined ? [] : draftFacts(o.draft, o.common);
  const textKeys = new Set(anchors(o.text).map((a) => `${a.kind}\u0000${a.key}`));
  // Code blocks of the draft that open with the same line are listed alike ("code block: cd app" twice): the n-th such
  // line of the list stands for the n-th such block, so that each is looked for in the text and counted on its own.
  const alike = (f: FactLine) => draftAnchors.filter((a) => a.kind === f.kind && showFact(a) === f.fact);
  const lineKeys = new Map<FactLine, string | null>();
  const nth = new Map<string, number>();
  for (const f of list ?? []) {
    const same = alike(f), id = `${f.kind}\u0000${f.fact}`, n = nth.get(id) ?? 0;
    nth.set(id, n + 1);
    lineKeys.set(f, same.length > 1 && n < same.length ? `${f.kind}\u0000${same[n]!.key}` : keyOf(f, draftAnchors));
  }
  const kOf = (f: FactLine) => (lineKeys.has(f) ? lineKeys.get(f)! : keyOf(f, draftAnchors));
  const inKeys = new Set<string>(), listed = new Set<string>();
  const inTexts: string[] = [];
  if (!list) {
    problems.push(o.draft === undefined
      ? `${o.factsFile} is missing: write one line per fact you were given and decide each; ${LINE_FORMS}`
      : `${o.factsFile} is missing: run "writehuman facts <draft> --out ${o.factsFile}" and decide every line`);
  } else {
    for (const u of unreadable(o.facts!)) {
      problems.push(CLAIM_LINE.test(u.text)
        ? `${o.factsFile}:${u.line}: claim lines are gone: a reason, a remark or a consequence is not a fact. Take the line out; what this reader needs of it goes into an answer, and a limit, exception or order is a "condition" line`
        : `${o.factsFile}:${u.line}: cannot read "${u.text.slice(0, 60)}"; ${LINE_FORMS}`);
    }
    const unlisted = new Set<string>();
    for (const a of draftAnchors) {
      const lines = list.filter((f) => f.kind === a.kind && f.fact === showFact(a)).length;
      if (lines < draftAnchors.filter((x) => x.kind === a.kind && showFact(x) === showFact(a)).length) unlisted.add(`${a.kind} ${showFact(a)}`);
    }
    for (const u of unlisted) problems.push(`${o.factsFile}: ${u} of the draft is not on the list; run "writehuman facts" again`);
    const bare: number[] = [];
    for (const f of list) {
      const where = `${o.factsFile}:${f.line}`;
      if (f.mark === "?") {
        problems.push(`${where}: ${f.kind} ${f.fact} is not decided; ${LINE_FORMS}`);
        continue;
      }
      if (!f.context && f.kind !== "condition" && o.draft !== undefined) {
        const a = draftAnchors.find((x) => x.kind === f.kind && showFact(x) === f.fact);
        if (a && context(o.draft, a)) bare.push(f.line);
      }
      if (f.piped && f.mark === "out") {
        problems.push(`${where}: the words after "<-" hold a "|" (a table row), so the reason cannot be told from them; run "writehuman facts <draft> --out ${o.factsFile}", which writes them with "/" and keeps a reason written after the last "|"`);
        continue;
      }
      if (f.mark === "out" && wordCount(f.why) < 3) problems.push(`${where}: out ${f.fact} needs a few words of why after a "|": "out ${f.kind} ${f.fact} | <why this reader does nothing with it>"`);
      const k = kOf(f);
      if (k === null) continue;
      listed.add(k);
      if (f.mark === "in") {
        inKeys.add(k);
        if (!f.fact.startsWith("code block: ")) inTexts.push(f.fact);
      }
    }
    if (bare.length) {
      problems.push(`${o.factsFile}: ${plural(bare.length, "line has", "lines have")} lost the words after "<-" (line ${bare.join(", ")}); run "writehuman facts <draft> --out ${o.factsFile}" to put them back, so that someone who has not seen the draft can read the list`);
    }
    for (const f of list) {
      const k = kOf(f);
      if (k === null || f.mark === "?") continue;
      const here = present(o.text, textKeys, f, k);
      if (f.mark === "in" && !here && !present(o.text, textKeys, f, k, true)) problems.push(`${f.kind} ${f.fact} is marked in but is not in the text`);
      if (f.mark === "out" && here && !inKeys.has(k) && !notAFact(f)) problems.push(`${f.kind} ${f.fact} is marked out but is in the text`);
    }
    // Facts of the text, read the way the draft's are read, that the list does not cover.
    const covered = list.filter((f) => f.kind !== "condition").map((f) => f.fact);
    // Common abbreviations are read here too: they stay off the list, but one the source does not have is new.
    const source = o.draft ?? o.facts!;
    // A code block of the text made of the list's code spans, one per line, adds nothing: the spans are listed.
    const spans = new Set(list.filter((f) => f.kind === "code").map((f) => /^`([^`]+)`$/.exec(f.fact)?.[1]?.trim()).filter((s) => s !== undefined));
    const ofSpans = (a: Anchor) => a.kind === "code" && /^(?:```|~~~)/.test(a.text) &&
      a.text.split("\n").slice(1).filter((l) => l.trim() && !/^[ \t]*(?:```|~~~)/.test(l)).every((l) => spans.has(l.trim()));
    for (const a of draftFacts(o.text, o.common, true)) {
      const k = `${a.kind}\u0000${a.key}`;
      if (listed.has(k) || covered.some((c) => hasToken(c, a.text) || c === showFact(a)) || ofSpans(a)) continue;
      // A name is compared by its words: "On Thursday Dana Whitfield" is not new when the source has "Thursday" and
      // "Dana Whitfield", capitalized, and "on" (the first word may be an ordinary one); nor is a name the source has
      // only at the start of a sentence.
      if (a.kind === "name" && a.text.split(/[ \t]+/).every((w, i) => hasToken(source, w) || (i === 0 && hasToken(source, w.toLowerCase())))) continue;
      const offList = a.kind === "name" && commonAbbreviation(a.text, o.common);
      problems.push(offList
        ? `${a.kind} ${showFact(a)} is in the text but not in ${o.draft === undefined ? o.factsFile : "the draft"}: take it out, unless the request states it`
        : `${a.kind} ${showFact(a)} is in the text but not on ${o.factsFile}: if the draft or the request states it, add "in Q1 ${a.kind} ${showFact(a)}"; otherwise take it out`);
      listed.add(k);
    }
  }

  let copiedLine = "";
  if (o.draft !== undefined) {
    const share = Math.min(1, copiedWords(o.text, o.draft) / Math.max(o.report.words, 1));
    if (share > 0) copiedLine = `; ${Math.round(share * 100)}% of the words are the draft's, in runs of ${COPY_RUN} or more`;
    if (share >= COPY_REFUSE) problems.push(`${Math.round(share * 100)}% of the text is the draft's own sentences: nothing was rewritten. Write it from ${o.cardFile} and ${o.factsFile}`);
  }

  // The hand-back note names every fact left out, so that the person who asked can have it back.
  const outs = list?.filter((f) => f.mark === "out") ?? [];
  if (o.note) {
    if (o.note.content === null || !o.note.content.trim()) problems.push(`${o.note.file} is missing: in a line or two, name what you left out so that someone who has not seen the list knows what it was, and end with the one or two items they are likeliest to want back`);
    // "Not a fact" spares the note only a word that still stands in the text; a name that is gone is named like any other.
    else for (const f of outs) if (!(notAFact(f) && hasToken(o.text, f.fact)) && !named(o.note.content, f)) problems.push(`${o.note.file} does not name ${f.kind} ${f.fact}, which is marked out`);
  }

  // How the text is used decides its form.
  const use = card?.use ?? null;
  const shape = shapeOf(o.text);
  const prose = proseWords(o.text);
  if (use === "lookup" && !shape.headings && !shape.items && !shape.tables && prose > LOOKUP_PLAIN) {
    problems.push(`the card says this text is looked up, but its ${prose} words outside code have no heading below the title, no list and no table to find one's place by: give it the sections readers know from texts of this kind, each under a plain heading of one to four words, and put what they take one at a time (changes, fixes, files to open, steps) in a list`);
  }
  if (use === "lookup") {
    const worked = outs.filter((f) => (f.kind === "path" || f.kind === "code" || f.kind === "url"));
    if (worked.length) notes.push(`marked out, though this reader looks things up in the text: ${worked.map((f) => `${f.kind} ${f.fact}`).join("; ")}. A thing they will open, copy, type or run while they act on the text is in, even when they could find it elsewhere`);
  }
  if (use !== "lookup") notes.push(...shortSections(o.text));
  // Each answer holds at least one fact that the list marks in for its question, when there is one to hold. A fact
  // that stands in Main counts for its question: the answer starts where Main stops, so it need not say it again. A
  // scene needs no listed fact.
  if (card && list) {
    for (const [id, answer] of card.answers) {
      const all = list.filter((f) => f.mark === "in" && f.q === id && f.kind !== "condition" && !f.fact.startsWith("code block: "));
      const ins = all.filter((f) => !(card.main && said(card.main, f)));
      if (ins.length && !all.some((f) => said(answer, f))) {
        problems.push(`${o.cardFile}: A${id.slice(1)} holds none of the facts marked in for ${id} (${ins.slice(0, 4).map((f) => `${f.kind} ${f.fact}`).join("; ")}): answer from the facts`);
      }
    }
  }
  // The main point: its facts are marked in, and the text opens with them.
  if (card?.main && list) {
    const mainKeys = new Set(anchors(card.main).map((a) => `${a.kind}\u0000${a.key}`));
    const opening = openingTop(o.text);
    const openKeys = new Set(anchors(opening).map((a) => `${a.kind}\u0000${a.key}`));
    for (const f of list) {
      if (f.kind === "condition" || f.mark === "?" || notAFact(f) || f.fact.startsWith("code block: ")) continue;
      const k = kOf(f) ?? "";
      if (!present(card.main, mainKeys, f, k)) continue;
      if (f.mark === "out") problems.push(`${o.cardFile}: Main holds ${f.kind} ${f.fact}, which is marked out on ${o.factsFile}: the main point is made of facts this reader needs`);
      else if (!present(opening, openKeys, f, k)) problems.push(`the first paragraph does not hold ${f.kind} ${f.fact} of Main: open the text with the main point, after the title and a byline if the form has one, and give the detail further down`);
    }
  }
  // The answers are the text; Main opens it and the answers start where it stops, so Main adds nothing to what the text
  // may hold. What the reader works with (code, tables) comes on top.
  // A text that is Main and the answers, word for word, always fits.
  const mainWords = card?.main ? wordCount(card.main) : 0;
  // A scene is told, not answered: it may take SCENE_BUDGET times the words of its line. It buys that room only when its
  // line names a fact of the list that stands in the text; a scene line that names nothing there counts as an answer.
  const namesSome = (s: string) => (list ?? []).some((f) => f.mark === "in" && f.kind !== "condition" && !notAFact(f) && !f.fact.startsWith("code block: ") &&
    said(s, f) && present(o.text, textKeys, f, kOf(f) ?? "", true));
  const told = new Map([...(card?.scenes ?? [])].filter(([, s]) => namesSome(s)));
  const bare = [...(card?.scenes ?? [])].filter(([id]) => !told.has(id));
  if (bare.length) {
    notes.push(`${bare.map(([id]) => `S${id.slice(1)}`).join(", ")} ${bare.length === 1 ? "names" : "name"} no fact of ${o.factsFile} that stands in the text, so ${bare.length === 1 ? "it counts" : "they count"} as an answer: a scene line names the particulars the text tells (who, when, what), and the text holds them`);
  }
  const plain = new Map([...(card?.answers ?? []), ...bare]);
  const wordsOf = (m: ReadonlyMap<string, string>, ids?: readonly string[]) => [...m].filter(([id]) => !ids || ids.includes(id)).reduce((n, [, a]) => n + wordCount(a), 0);
  const answerWords = wordsOf(plain);
  const sceneIds = [...told.keys()];
  const sceneWords = wordsOf(told);
  const cardLines = card ? [...card.answers.values(), ...card.scenes.values()] : [];
  // In a text that is looked up, each fact that "facts" listed from the draft, that is marked in and stands in the text,
  // and that neither Main nor an answer holds is working material (a step, a setting, a value, a limit) and brings the
  // few words that say what it is. A fact counts once, however many lines name it.
  const workedKeys = new Set<string>();
  if (use === "lookup" && card && list && o.draft !== undefined) {
    for (const f of list) {
      if (f.mark !== "in" || f.kind === "condition" || notAFact(f) || (card.main && said(card.main, f)) || cardLines.some((a) => said(a, f))) continue;
      if (!draftAnchors.some((a) => a.kind === f.kind && showFact(a) === f.fact)) continue;
      const k = kOf(f);
      if (k !== null && present(o.text, textKeys, f, k, true)) workedKeys.add(k);
    }
  }
  const worked = workedKeys.size;
  const baseOf = (a: number, s: number) => Math.floor(Math.max(BUDGET * a + SCENE_BUDGET * s, mainWords + a + s));
  const scaled = BUDGET * answerWords + SCENE_BUDGET * sceneWords;
  const base = baseOf(answerWords, sceneWords);
  // Parts are not room. For a card read once in parts, done prints the words that the questions past the sixth add to
  // the limit, as a thing to check; a text that is its story (an essay) is where parts belong, and gets no note.
  if (card && use === "once" && !card.story && card.parts.filter((p) => p.name !== null).length > 1) {
    const first = [...card.questions.keys()].slice(0, MAX_QUESTIONS);
    const added = base - baseOf(wordsOf(plain, first), wordsOf(told, first));
    notes.push(`the card says read once and puts its ${card.questions.size} questions in ${card.parts.length} parts (${card.parts.map((p) => p.name ?? "no name").join("; ")}); the questions past the sixth add ${added} words to the limit. Check which this text is: parts are not room, and a post, a letter or an announcement read once is one part, however its draft is cut; a text that ${MAX_QUESTIONS} questions cannot hold, or one made of texts of their own, has parts`);
  }
  const draftProse = o.draft === undefined ? 0 : proseWords(o.draft);
  // A text with scenes is never longer than its draft.
  const limit = Math.min(base + FACT_WORDS * worked, sceneWords && o.draft !== undefined ? draftProse : Infinity);
  const sceneNames = sceneIds.map((id) => `S${id.slice(1)}`).join(", ");
  const limitLine = `limit ${limit}: ${BUDGET} times the answers' ${answerWords}` +
    (sceneWords ? `, ${SCENE_BUDGET} times the ${sceneWords} words of ${sceneIds.length === 1 ? "scene" : "scenes"} ${sceneNames}` : "") +
    (base > scaled ? `, raised to Main${sceneWords ? ", the answers and the scenes" : " and the answers"}, ${base}` : "") +
    (use === "lookup" ? `, and ${FACT_WORDS} for each of ${plural(worked, "fact", "facts")} marked in that no answer holds` : "") +
    (limit < base + FACT_WORDS * worked ? `, held to the draft's ${draftProse}, since a text with scenes is never longer than its draft` : "");
  if (card && !card.answerProblems.length && (answerWords || sceneWords) && prose > limit) {
    const held = limit < base + FACT_WORDS * worked ? `, held to the draft's ${draftProse}` : "";
    problems.push(`the text has ${prose} words outside code blocks and tables, more than ${limit} (the answers ${answerWords}${sceneWords ? `, the scenes ${sceneWords}` : ""}${mainWords ? `, Main ${mainWords}` : ""}${worked ? `, ${FACT_WORDS} words for each of ${worked} facts marked in that no answer holds` : ""}${held}): cut what is not an answer${sceneWords ? " or a scene" : ""}, or, if this reader needs it, say it in the answer`);
  } else if (card && !card.answerProblems.length && (answerWords || sceneWords) && limit - prose <= Math.max(AT_LIMIT, AT_LIMIT_SHARE * limit)) {
    // The limit is no target: it only refuses more.
    notes.push(`the text ends ${limit - prose} words under its limit of ${limit}: check that it was not written to the count. It is done when it holds what the person who asked wanted said and what this reader needs; the limit only refuses more`);
  }
  const errors = o.report.findings.filter((f) => f.severity === "error");
  if (errors.length) problems.push(`check: ${errors.length} error-level findings left (${[...new Set(errors.map((f) => f.rule))].join(", ")})`);

  const ins = list?.filter((f) => f.mark === "in").length ?? 0;
  const firstFact = wordsBeforeFirst(o.text, inKeys, inTexts);
  const draftWords = o.draft === undefined ? 0 : wordCount(mask(o.draft));
  // How many of the listed facts (not conditions, not words marked "not a fact") the draft and the text hold, so that
  // the writer sees what the text dropped.
  // A fact the anchors do not read on its own ("Node") is looked for by its words.
  const facts = (list ?? []).filter((f) => f.kind !== "condition" && f.mark !== "?" && !notAFact(f)).map((f) => ({ f, k: kOf(f) ?? "" }));
  const draftKeys = new Set(anchors(o.draft ?? "").map((a) => `${a.kind}\u0000${a.key}`));
  const inDraft = o.draft === undefined ? 0 : facts.filter(({ f, k }) => present(o.draft!, draftKeys, f, k)).length;
  const inText = facts.filter(({ f, k }) => present(o.text, textKeys, f, k, f.mark === "in")).length;
  const withFacts = (n: number) => (list ? `, ${plural(n, "listed fact", "listed facts")}` : "");
  const pct = (n: number) => (draftWords ? ` (${Math.round((100 * n) / draftWords)}%)` : "");
  const counts = [
    o.draft === undefined ? "" : `draft ${draftWords}${withFacts(inDraft)}`,
    card?.answers.size || card?.scenes.size ? `answers ${answerWords}${sceneWords ? `, scenes ${sceneWords}` : ""}${mainWords ? `, Main ${mainWords}` : ""}` : "",
    `text ${o.report.words}${pct(o.report.words)}${withFacts(inText)}`,
  ].filter(Boolean).join("; ") + `; ${prose} outside code blocks and tables`;
  const numbers = `words: ${counts}; ${card?.answers.size || card?.scenes.size ? `${limitLine}; ` : ""}facts in ${ins}, out ${outs.length}; words before the first fact marked in: ${firstFact ?? "none"}${copiedLine}`;
  const handBack = o.note?.content?.trim() ? o.note.content.trim() : "";
  return {
    problems, notes, numbers, shape: `${showShape(shape)}${use ? `; the card says ${use === "lookup" ? "looked up" : "read once"}` : ""}`,
    openings: openings(o.text), again: saidAgain(o.text, facts), parts: card ? partWords(o.text, card) : [], handBack,
  };
}

// The headings of a text below its title, each with the level it stands at (a pseudo-heading below every "#" level).
function headingsOf(text: string): { at: number; level: number; name: string }[] {
  const bl = blocks(text);
  return bl.flatMap((b, i) => {
    if (b.kind !== "heading" || (i === 0 && bl.length > 1)) return [];
    const raw = text.slice(b.start, b.end).trim();
    const hashes = /^#{1,6}(?=[ \t])/.exec(raw);
    return [{ at: i, level: hashes ? hashes[0].length : 7, name: raw.replace(/^#{1,6}[ \t]+/, "").replace(/^[*_]+|[*_:]+$/g, "").trim() }];
  });
}

const PART_SECTION_OVER = 2; // a section with more than this many times the words of its part's answers gets a note

// For a card in parts: each part's name and the words of its answers, and, when the text has a heading for each part
// in the card's order (by name, or the top headings one to one), the words of its section, with a note where a
// section has more than twice the words of its answers. Nothing is refused by part.
export function partWords(text: string, card: Card): string[] {
  if (!card.parts.some((p) => p.name !== null)) return [];
  const words = card.parts.map((p) => p.questions.reduce((n, id) => n + wordCount(card.answers.get(id) ?? ""), 0));
  const told = card.parts.map((p) => p.questions.reduce((n, id) => n + wordCount(card.scenes.get(id) ?? ""), 0));
  const hs = headingsOf(text);
  const wordsOf = (name: string) => new Set(norm(name).split(" ").filter(Boolean));
  const matches = (h: string, p: string) => {
    const a = wordsOf(h), b = wordsOf(p);
    return (b.size > 0 && [...b].every((w) => a.has(w))) || (a.size > 0 && [...a].every((w) => b.has(w)));
  };
  let at: number[] | null = [];
  let from = 0;
  for (const p of card.parts) {
    const i = hs.findIndex((h, j) => j >= from && p.name !== null && matches(h.name, p.name));
    if (i < 0) {
      at = null;
      break;
    }
    at.push(i);
    from = i + 1;
  }
  if (!at) {
    const top = Math.min(...hs.map((h) => h.level));
    const tops = hs.map((h, i) => ({ h, i })).filter(({ h }) => h.level === top).map(({ i }) => i);
    at = tops.length === card.parts.length ? tops : null;
  }
  const bl = blocks(text);
  const sections = at?.map((i, n) => {
    const start = bl[hs[i]!.at]!.end;
    const next = at![n + 1];
    const end = next === undefined ? text.length : bl[hs[next]!.at]!.start;
    return proseWords(text.slice(start, end));
  });
  return card.parts.map((p, n) => {
    const s = sections?.[n];
    const over = s !== undefined && s > PART_SECTION_OVER * words[n]! + SCENE_BUDGET * told[n]!;
    return `${p.name ?? `part ${n + 1}`}: answers ${words[n]}${told[n] ? `, scenes ${told[n]}` : ""}${s === undefined ? "" : `, section ${s}`}${over ? `, more than twice its answers${told[n] ? ` and ${SCENE_BUDGET} times its scenes` : ""}` : ""}`;
  });
}
