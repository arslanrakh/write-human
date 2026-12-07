// Command line entry point: argument parsing, input and output, exit codes.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import pkg from "../../package.json" with { type: "json" };
import { analyze, type Report } from "./engine.ts";
import { factDiff } from "./facts.ts";
import { assertPack, loadPack, SetupError } from "./pack.ts";
import { toHtml, toText } from "./report.ts";
import { cardTemplate, draftFacts, factsFile, gate, readCard, showFact, type Common } from "./gate.ts";
import { langOf, mask, WORD_RE } from "./text.ts";

const USAGE = `writehuman ${pkg.version}
Flags prose that reads like LLM output: words, phrases, sentence moves, markup and typography that
LLMs use far more often than people do.

Usage:
  writehuman check <files...|-> [options]      check text or markdown files ("-" reads stdin)
  writehuman reader [<file>]                   write the reader card template (default reader.md), or
                                               check that every part of it is filled in
  writehuman facts <draft> [--out <file>]      the numbers, names, code, paths and URLs of the draft, one
                                               per line; --out writes them as a list to decide (default
                                               facts.md next to the draft), under the draft's headings,
                                               keeping lines already there; --lang names the pack whose
                                               common words are not names
  writehuman done [<draft>] <text>             passes when the card is filled in, every fact on the list
                                               is decided, the facts marked in are in the text and no
                                               other fact is, the first paragraph holds the facts of the
                                               card's Main line, the text is not the draft handed back, its
                                               words outside code and tables are at most one and a half
                                               times the words of the answers (or Main and the answers,
                                               if that is more), a text the card says is looked up has a
                                               heading, a list or a table once it is over 120 words,
                                               note.md names every fact left out, and no error-level
                                               finding is left; prints the words of draft, answers and
                                               text, the words of each part of a card in parts, how many
                                               listed facts draft and text hold, the shape of the text
                                               (paragraphs, headings, list items, the longest sentence),
                                               the first sentence of each paragraph, and the sentences of
                                               running text further down whose listed facts all stand in
                                               the first paragraph
  writehuman diff <original> <rewrite> [--format text|json]
                                               facts (numbers, code, paths, URLs, hashes, names)
                                               that a rewrite lost or added, and the change in length

Options for check:
  --lang <code>       language pack, for example en (default: detected from the text)
  --format <format>   text (default), json or html
  --out <file>        write the report to a file instead of stdout
  --title <text>      title of the html report
  --pairs             also report rare word pairs (always on for packs in the old format)
  --use <use>         read-once (default) or looked-up: in a text that is looked up, such as a
                      handbook, a heading that opens with What, Why or How is a warning, not an error

  -h, --help          show this help
  --version           show the version

facts --out and done look for reader.md, facts.md and note.md next to the draft and the text; --reader,
--facts and --note name other files.

Exit codes: 0 no error-level findings, 1 error-level findings (diff: facts lost; reader, facts --out
and done: not finished yet),
2 usage error or the check could not run (for example, a missing language pack).
Language packs are looked up next to the installed package; WRITEHUMAN_PACKS=<dir> overrides that.
`;

// A mistake in the command line. The CLI prints it with a pointer to --help and exits with code 2.
class UsageError extends Error {}

type Parsed = { positionals: string[]; options: Map<string, string>; flags: Set<string> };

// Minimal parser: "--name value" and "--name=value" for the given value options, "--name" for the given flags,
// "-" and anything that does not start with "-" as positionals, "--" ends the options.
function parseArgs(args: readonly string[], valueOptions: readonly string[], flagOptions: readonly string[] = []): Parsed {
  const positionals: string[] = [];
  const options = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--") {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (a === "-" || !a.startsWith("-")) {
      positionals.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const name = a.startsWith("--") ? a.slice(2, eq < 0 ? undefined : eq) : "";
    if (flagOptions.includes(name)) {
      if (eq >= 0) throw new UsageError(`option --${name} takes no value`);
      flags.add(name);
      continue;
    }
    if (!valueOptions.includes(name)) throw new UsageError(`unknown option ${eq < 0 ? a : a.slice(0, eq)}`);
    const value = eq >= 0 ? a.slice(eq + 1) : args[++i];
    if (value === undefined) throw new UsageError(`option --${name} needs a value`);
    options.set(name, value);
  }
  return { positionals, options, flags };
}

function oneOf(name: string, value: string | undefined, allowed: readonly string[], fallback: string): string {
  if (value === undefined) return fallback;
  if (!allowed.includes(value)) throw new UsageError(`--${name} must be one of ${allowed.join(", ")}, got "${value}"`);
  return value;
}

function readInput(file: string): string {
  try {
    return readFileSync(file === "-" ? 0 : file, "utf8");
  } catch (e) {
    throw new SetupError(`cannot read ${file === "-" ? "stdin" : file}: ${(e as Error).message}`);
  }
}

function output(text: string, out: string | undefined): void {
  if (out === undefined) {
    process.stdout.write(text + "\n");
    return;
  }
  try {
    writeFileSync(out, text);
  } catch (e) {
    throw new SetupError(`cannot write ${out}: ${(e as Error).message}`);
  }
}

function check(args: readonly string[]): number {
  const { positionals, options, flags } = parseArgs(args, ["lang", "format", "out", "title", "use"], ["pairs"]);
  const format = oneOf("format", options.get("format"), ["text", "json", "html"], "text");
  const use = oneOf("use", options.get("use"), ["read-once", "looked-up"], "read-once") === "looked-up" ? "lookup" : "once";
  const lang = options.get("lang");
  if (lang !== undefined) assertPack(lang);
  if (!positionals.length) {
    // Without files, read a pipe; on an interactive terminal that would just hang.
    if (process.stdin.isTTY) throw new UsageError("no input: pass files, or \"-\" to read stdin");
    positionals.push("-");
  }
  const items = positionals.map((file) => {
    const text = readInput(file);
    return { text, report: analyze(text, file === "-" ? "<stdin>" : file, lang, { pairs: flags.has("pairs"), use }) };
  });
  const reports: Report[] = items.map((i) => i.report);
  const out = format === "json" ? JSON.stringify(reports, null, 2)
    : format === "html" ? toHtml(items, options.get("title") ?? "writehuman")
    : toText(reports);
  output(out, options.get("out"));
  return reports.some((r) => r.counts.error > 0) ? 1 : 0;
}

function diff(args: readonly string[]): number {
  const { positionals, options } = parseArgs(args, ["format"]);
  const format = oneOf("format", options.get("format"), ["text", "json"], "text");
  const [original, rewrite, ...extra] = positionals;
  if (original === undefined || rewrite === undefined || extra.length) throw new UsageError("diff needs exactly two files: <original> <rewrite>");
  const origText = readInput(original), newText = readInput(rewrite);
  const d = factDiff(origText, newText);
  if (format === "json") {
    output(JSON.stringify({ ...d, words: { original: proseWords(origText), rewrite: proseWords(newText) } }, null, 2), undefined);
  } else {
    const lines = [`${rewrite} vs ${original}: ${d.lost.length} facts lost, ${d.added.length} added`, `  length   ${lengthLine(origText, newText)}`];
    for (const a of d.lost) lines.push(`  error    lost ${a.kind.padEnd(6)} ${a.text}`);
    for (const a of d.added) lines.push(`  warning  new  ${a.kind.padEnd(6)} ${a.text}  (not in the original; check it is not invented)`);
    output(lines.join("\n"), undefined);
  }
  return d.lost.length ? 1 : 0;
}

// Words of prose, counted as check counts them: code, URLs and paths are not words.
const proseWords = (text: string) => mask(text).match(WORD_RE)?.length ?? 0;

function lengthLine(original: string, rewrite: string): string {
  const a = proseWords(original), b = proseWords(rewrite);
  return `${a} -> ${b} words${a ? ` (${Math.round((100 * b) / a)}% of the original)` : ""}`;
}

// The pack's common words: the pair vocabulary and the word forms it knows. Abbreviations that people write as ordinary
// words ("PR", "API") are not facts to decide, and an ordinary word opening a run of capitalized words ("The") is not
// part of a name. Without a pack every abbreviation is listed and every run stays whole.
function commonWords(text: string, lang: string | undefined): Common | undefined {
  try {
    const pack = loadPack(lang ?? langOf(mask(text)) ?? "en");
    const index = pack.pairs?.index;
    if (!index) return undefined;
    return (w) => index.has(w) || (pack.forms.get(w) ?? "\u0000") !== "\u0000";
  } catch (e) {
    if (e instanceof SetupError) return undefined;
    throw e;
  }
}

function readIfThere(file: string): string | null {
  return existsSync(file) ? readInput(file) : null;
}

function readerCommand(args: readonly string[]): number {
  const { positionals } = parseArgs(args, []);
  if (positionals.length > 1) throw new UsageError("reader takes at most one file");
  const file = positionals[0] ?? "reader.md";
  if (!existsSync(file)) {
    output(cardTemplate(), file);
    process.stdout.write(`${file}: written. Fill in the reader's image from the request, the place, the conversation and a first reading of the draft; Main and the answers wait for facts.md.\n`);
    return 1;
  }
  const card = readCard(readInput(file));
  const problems = card.problems;
  // The answers are written once the facts are decided; until then they are shown, not counted.
  const later = card.answerProblems.map((p) => `  once facts.md is decided: ${p}\n`).join("");
  process.stdout.write(problems.length ? `${file}: not filled in yet\n${problems.map((p) => `  ${p}\n`).join("")}${later}` : `${file}: filled in\n${later}`);
  return problems.length ? 1 : 0;
}

const near = (file: string, name: string) => join(dirname(file), name);

function factsCommand(args: readonly string[]): number {
  const { positionals, options } = parseArgs(args, ["format", "out", "reader", "lang"]);
  const lang = options.get("lang");
  if (lang !== undefined) assertPack(lang);
  const format = oneOf("format", options.get("format"), ["text", "json"], "text");
  if (positionals.length !== 1 || positionals[0] === "-") throw new UsageError("facts needs exactly one file");
  const file = positionals[0]!;
  const draft = readInput(file);
  const out = options.get("out");
  if (out === undefined) {
    const list = draftFacts(draft, commonWords(draft, lang));
    output(format === "json" ? JSON.stringify(list, null, 2) : list.map((a) => `${a.kind.padEnd(7)}${showFact(a)}`).join("\n"), undefined);
    return 0;
  }
  // The reader comes first: the facts are decided for this reader, so no list until the card is filled in.
  const cardFile = options.get("reader") ?? near(out, "reader.md");
  const card = readIfThere(cardFile);
  const problems = card === null ? [`missing: run "writehuman reader ${cardFile}"`] : readCard(card).problems;
  if (problems.length) {
    process.stdout.write(`${cardFile} first: who reads this, what will they do once they have read it, and what do they ask?\n${problems.map((p) => `  ${p}\n`).join("")}`);
    return 1;
  }
  const f = factsFile(draft, file, readIfThere(out) ?? undefined, commonWords(draft, lang));
  output(f.content, out);
  process.stdout.write(`${out}: ${f.added} facts added, ${f.open} lines to decide\n`);
  return f.open ? 1 : 0;
}

function doneCommand(args: readonly string[]): number {
  const { positionals, options } = parseArgs(args, ["lang", "reader", "facts", "note"]);
  const lang = options.get("lang");
  if (lang !== undefined) assertPack(lang);
  if (positionals.length < 1 || positionals.length > 2 || positionals.includes("-")) throw new UsageError("done needs the text, or the draft and the text");
  const textFile = positionals.at(-1)!;
  const draftFile = positionals.length === 2 ? positionals[0] : undefined;
  const text = readInput(textFile);
  const cardFile = options.get("reader") ?? near(textFile, "reader.md");
  const listFile = options.get("facts") ?? near(textFile, "facts.md");
  const side = (name: string) => {
    const file = options.get(name) ?? near(textFile, `${name}.md`);
    return { file, content: readIfThere(file) };
  };
  // The check reads the text the way the card says it is used.
  const card = readIfThere(cardFile);
  const use = card === null ? undefined : readCard(card).use ?? undefined;
  const g = gate({
    text, report: analyze(text, textFile, lang, { use }), card, cardFile, facts: readIfThere(listFile), factsFile: listFile,
    draft: draftFile === undefined ? undefined : readInput(draftFile), note: side("note"),
    common: commonWords(text, lang),
  });
  const head = g.problems.length ? `${textFile}: not done, ${g.problems.filter((p) => !p.startsWith("  ")).length} open` : `${textFile}: done`;
  const lines = [
    head, `  ${g.numbers}`, `  shape: ${g.shape}`,
    ...(g.parts.length ? ["  parts: the words of each part's answers, and of its section in the text", ...g.parts.map((s) => `    ${s}`)] : []),
    ...(g.openings.length ? ["  openings: the first sentence of each paragraph, and the headings; read them as the reader on the card", ...g.openings.map((s) => `    ${s}`)] : []),
    ...(g.again.length ? ["  said again? these sentences hold only facts the first paragraph already gives; does each say anything the opening has not?", ...g.again.map((s) => `    ${s}`)] : []),
    ...g.problems.map((p) => `  open  ${p}`), ...g.notes.map((n) => `  note  ${n}`),
  ];
  if (g.handBack && !g.problems.length) lines.push(`  hand back with: ${g.handBack.replace(/\s+/g, " ")}`);
  process.stdout.write(lines.join("\n") + "\n");
  return g.problems.length ? 1 : 0;
}

function main(argv: readonly string[]): number {
  const [command, ...rest] = argv;
  const helpAsked = argv.slice(0, argv.includes("--") ? argv.indexOf("--") : undefined).some((a) => a === "-h" || a === "--help");
  if (command === "--version" || command === "-v") {
    process.stdout.write(`${pkg.version}\n`);
    return 0;
  }
  if (helpAsked || command === "help") {
    process.stdout.write(USAGE);
    return 0;
  }
  if (command === undefined) {
    process.stderr.write(USAGE);
    return 2;
  }
  if (command === "check") return check(rest);
  if (command === "diff") return diff(rest);
  if (command === "facts") return factsCommand(rest);
  if (command === "reader") return readerCommand(rest);
  if (command === "done") return doneCommand(rest);
  throw new UsageError(`unknown command "${command}"`);
}

// A reader that stops early (writehuman ... | head) is not an error.
process.stdout.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code === "EPIPE") process.exit(process.exitCode ?? 0);
  throw e;
});

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  if (e instanceof UsageError) process.stderr.write(`writehuman: ${e.message}\nRun "writehuman --help" for usage.\n`);
  else if (e instanceof SetupError) process.stderr.write(`writehuman: ${e.message}\n`);
  else process.stderr.write(`writehuman: unexpected error: ${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  process.exitCode = 2;
}
