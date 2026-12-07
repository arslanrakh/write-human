// The gate (cli/src/gate.ts): reader card, list of facts, done; and the length line of diff.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { Report } from "../src/engine.ts";
import { cardTemplate, copiedSentences, copiedWords, draftFacts, factsFile, gate, openingParagraph, openings, parseFacts, readCard, saidAgain, shapeOf, unreadable } from "../src/gate.ts";
import { FIXTURES, run, tempDir } from "./helpers.ts";

const DRAFT = [
  "# Release Notes For Tool",
  "",
  "This section explains everything about the new release of the tool in detail. Version 2.4 drops support for Node 16.",
  "",
  "Builds now take about 40 seconds on the shared runners.",
  "",
  "```sh",
  "npm install -g tool@2.4",
  "```",
  "",
].join("\n");

const CARD = [
  "Reader: Ana, who maintains the build scripts of a service on Node 16, reads it in a hurry between two reviews",
  "Knows:  npm, Node versions, our CI; nothing about what 2.4 changes",
  "Does not know: nothing",
  "Goal:   she decides whether to upgrade to 2.4 today or move off Node 16 first",
  "Aim:    tell them",
  "Holds:  nothing more: she has to read it before she upgrades",
  "No use: the history of the release: she only upgrades",
  "Use:    read once, a post in the team channel",
  "",
  "Q1 does 2.4 break my build on Node 16, so that I can decide whether to upgrade today?",
  "Q2 how do I install it, so I can do it right after?",
  "",
  "Main: Version 2.4 needs a newer Node than 16.",
  "",
  "A1 Version 2.4 needs a newer Node than 16, so move off Node 16 before you upgrade.",
  "A2 Install it with the command below.",
  "",
].join("\n");

describe("reader card", () => {
  test("the template does not pass, a filled card does", () => {
    assert.deepEqual(readCard(cardTemplate()).problems, [
      "Reader: still the template text", "Knows: still the template text", "Does not know: still the template text",
      "Goal: still the template text", "Aim: still the template text", "Holds: still the template text", "No use: still the template text",
      "Use: still the template text", "Q1: no question written in the reader's words",
    ]);
    // The template's Part line is a hint, not a part: a card without a Part line of its own is one part.
    assert.deepEqual(readCard(cardTemplate()).parts, [{ name: null, questions: [] }].filter((p) => p.questions.length));
    assert.deepEqual(readCard(CARD).problems, []);
    assert.equal(readCard(CARD).use, "once");
    assert.deepEqual(readCard(CARD.replace("so I can do it right after?", "so that my build is not stuck?")).problems, []);
  });

  test("a goal of finding things out is a goal", () => {
    assert.deepEqual(readCard(CARD.replace(/^Goal:.*$/m, "Goal: find out how bad the outage was, what caused it and what changes by when")).problems, []);
  });

  test("the list of facts names the record of a kind of text as a ground for in", () => {
    assert.match(factsFile(DRAFT, "draft.md").content, /record \(what happened, when and who did it; each change of a release; who owns a follow-up and by when; who\n# is thanked\)/);
  });

  test("a question needs its purpose, and understanding is not a goal", () => {
    const c = readCard(CARD.replace("so I can do it right after?", "please?").replace(/^Goal:.*$/m, "Goal: they understand the new release"));
    assert.deepEqual(c.problems, [
      "Goal: say what they do or decide once they have read it, or what they came to find out, thing by thing; understanding is not a goal",
      "Q2: say what they need the answer for (\"so that I can ...\"), or leave the question out",
    ]);
  });

  test("each question has its answer, in 40 words at most, and the answers wait for the facts", () => {
    assert.deepEqual(readCard(CARD).answerProblems, []);
    assert.equal(readCard(CARD).answers.get("Q2"), "Install it with the command below.");
    const long = readCard(CARD.replace(/^A1 .*$/m, `A1 ${"word ".repeat(41)}`).replace(/^A2 .*\n/m, ""));
    assert.deepEqual(long.answerProblems, [
      'A1: 41 words; say in 40 words or fewer what this reader needs for the "so that" of Q1',
      'A2: no answer to Q2; write "A2 ..." for it: what this reader needs for its "so that" that Main has not said, from the facts: a sentence that says what it is about, then short ones, 40 words at most',
    ]);
    assert.deepEqual(long.problems, []);
    const dir = tempDir();
    writeFileSync(join(dir, "draft.md"), DRAFT);
    writeFileSync(join(dir, "reader.md"), CARD.replace(/^A[12] .*\n/gm, ""));
    const r = run(["reader", join(dir, "reader.md")]);
    assert.equal(r.code, 0);
    // Main is the short answer to Q1, so Q1 needs no line of its own; Q2 does.
    assert.match(r.stdout, /filled in\n {2}once facts\.md is decided: A2: no answer to Q2/);
    assert.doesNotMatch(r.stdout, /A1: no answer/);
    assert.match(readCard(CARD.replace(/^Main:.*$/m, "").replace(/^A1 .*\n/m, "")).answerProblems.join("\n"), /A1: no answer to Q1/);
    assert.match(run(["facts", join(dir, "draft.md"), "--out", join(dir, "facts.md")]).stdout, /5 facts added/);
  });

  test("a card with more than six questions is refused", () => {
    const many = CARD + [3, 4, 5, 6, 7].map((n) => `Q${n} what about part ${n} of it, so that I can plan step ${n}?\nA${n} Part ${n} needs nothing.`).join("\n") + "\n";
    assert.deepEqual(readCard(many).problems, [
      'Q7: more than 6 questions; keep the 6 this reader would ask first, or, when they need more of a long text, put the questions in parts, each opened by a "Part: <name>" line',
    ]);
  });

  test("questions may stand in parts of at most six each, numbered through", () => {
    const qa = (n: number) => `Q${n} what about step ${n} of it, so that I can plan step ${n}?\nA${n} Step ${n} needs nothing.`;
    const card = (parts: number[][]) => CARD.replace(/^Q1[\s\S]*?(?=^Main:)/m, "").replace(/^A[12] .*\n/gm, "") +
      parts.map((qs, i) => `Part: part ${i + 1}\n${qs.map(qa).join("\n")}`).join("\n\n") + "\n";
    const two = readCard(card([[1, 2, 3, 4, 5, 6], [7, 8]]));
    assert.deepEqual(two.problems, []);
    assert.deepEqual(two.answerProblems, []);
    assert.deepEqual(two.parts, [{ name: "part 1", questions: ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6"] }, { name: "part 2", questions: ["Q7", "Q8"] }]);
    assert.deepEqual(readCard(card([[1, 2, 3, 4, 5, 6, 7], [8]])).problems, [
      'Q7: more than 6 questions in part part 1; keep the 6 this reader would ask first, or open a new part with a "Part: <name>" line',
    ]);
    assert.deepEqual(readCard(card([[1], []])).problems, ["Part: part 2 has no question; give it its questions, or take the line out"]);
    // A card without a Part line is one part, as before.
    assert.deepEqual(readCard(CARD).parts, [{ name: null, questions: ["Q1", "Q2"] }]);
  });

  test("the card names the aim of the person who asked and what holds the reader", () => {
    assert.deepEqual(readCard(CARD.replace(/^Aim:.*\n/m, "").replace(/^Holds:.*\n/m, "")).problems, ["Aim: missing", "Holds: missing"]);
    // "tell them" and "nothing more" are answers of their own; anything else says more than a word or two.
    assert.deepEqual(readCard(CARD.replace(/^Aim:.*$/m, "Aim: Tell them.").replace(/^Holds:.*$/m, "Holds: nothing more")).problems, []);
    assert.deepEqual(readCard(CARD.replace(/^Aim:.*$/m, "Aim: win them").replace(/^Holds:.*$/m, "Holds: engaging tone")).problems, [
      'Aim: say more than "win them"',
      'Holds: say more than "engaging tone", or write "nothing" when that is true',
    ]);
    const story = CARD.replace(/^Aim:.*$/m, "Aim: tell them, and win them to try the new build on one service first")
      .replace(/^Holds:.*$/m, "Holds: how the author lost a day to the Node 16 build last spring, a problem she has too");
    assert.deepEqual(readCard(story).problems, []);
  });

  test("the card is the reader's image: what they do not know and what is of no use to them, or nothing", () => {
    const old = CARD.replace(/^Does not know:.*\n/m, "").replace(/^No use:.*\n/m, "Stops: when she knows whether to upgrade\n");
    assert.deepEqual(readCard(old).problems, ["Does not know: missing", "No use: missing"]);
    assert.deepEqual(readCard(CARD.replace(/^No use:.*$/m, "No use: Nothing.")).problems, []);
    assert.deepEqual(readCard(CARD.replace(/^Does not know:.*$/m, "Does not know: shims")).problems, [
      'Does not know: say more than "shims", or write "nothing" when that is true',
    ]);
    assert.deepEqual(readCard(CARD.replace(/^Goal:.*$/m, "Goal: nothing")).problems, ['Goal: say more than "nothing"']);
  });

  test("Main comes before the answers, in 30 words at most", () => {
    assert.equal(readCard(CARD).main, "Version 2.4 needs a newer Node than 16.");
    assert.deepEqual(readCard(CARD.replace(/^Main:.*\n/m, "")).answerProblems, [
      'Main: missing; before the answers, write "Main: ...": the short answer to Q1, the one thing this reader most needs, so that they know what they are reading; for a proposal, what is proposed with its main ground',
    ]);
    assert.deepEqual(readCard(CARD.replace(/^Main:.*$/m, `Main: ${"word ".repeat(30)}`)).answerProblems, []);
    assert.deepEqual(readCard(CARD.replace(/^Main:.*$/m, `Main: ${"word ".repeat(31)}`)).answerProblems, [
      "Main: 31 words; say in 30 words or fewer the one thing this reader most needs, and leave the rest to the answers",
    ]);
    const template = cardTemplate().split("\n").filter(Boolean).map((l) => l.split(/[ :]/)[0]);
    assert.deepEqual(template.slice(-3), ["Q1", "Main", "A1"]);
    assert.deepEqual(readCard(CARD.replace(/^(Main|A1).*\n/gm, "")).answerProblems.map((p) => p.split(":")[0]), ["Main", "A1"]);
  });

  test("the opening is the first paragraph after the title and a byline", () => {
    assert.equal(openingParagraph("# Title\n\nBy Ana Lee, 3 May\n\nVersion 2.4 is out.\n\nMore.\n"), "Version 2.4 is out.");
    assert.equal(openingParagraph("# Title\n\nVersion 2.4 is out.\n\nMore.\n"), "Version 2.4 is out.");
    // By shape: a label and a colon, a line of names and dates, short lines with no full stop; a sentence is the opening.
    assert.equal(openingParagraph("# Title\n\nAuthors: Dana Whitfield and Sam Okafor, with notes from the build team.\n\nVersion 2.4 is out.\n\nMore.\n"), "Version 2.4 is out.");
    assert.equal(openingParagraph("# Title\n\nBy Ana Lee and Sam Okafor, 3 May 2026.\n\nVersion 2.4 is out.\n\nMore.\n"), "Version 2.4 is out.");
    assert.equal(openingParagraph("# Title\n\nStatus: draft\nOwner: Ana Lee, platform team\n\nVersion 2.4 is out.\n\nMore.\n"), "Version 2.4 is out.");
    assert.equal(openingParagraph("# Title\n\nVersion 2.4 is out.\n\nBy Ana Lee.\n"), "Version 2.4 is out.");
    assert.equal(openingParagraph("# Title\n\nBy Ana Lee, 3 May\n\n"), "By Ana Lee, 3 May");
    assert.deepEqual(openings("# Title\n\nVersion 2.4 is out. It needs Node 18.\n\n## Install\n\nRun the command\nbelow. Then restart.\n"), [
      "Version 2.4 is out.", "## Install", "Run the command below.",
    ]);
  });

  test("an answer holds a fact marked in for its question", () => {
    const draft = "Version 2.4 drops Node 16.\n";
    const run = (card: string) => gate({
      text: "Version 2.4 drops Node 16.\n", draft, facts: "in Q1 number 2.4   <- x\nin Q1 number 16   <- x\nin name Node   <- x\n",
      card, cardFile: "reader.md", factsFile: "facts.md", report: { words: 5, findings: [] } as unknown as Report,
    }).problems.filter((p) => /holds none/.test(p));
    assert.deepEqual(run(CARD), []);
    const offMain = CARD.replace(/^Main:.*$/m, "Main: The new release changes what your build needs.");
    assert.deepEqual(run(offMain.replace(/^A1 .*$/m, "A1 The weather is fine and the sky is clear today.")), [
      "reader.md: A1 holds none of the facts marked in for Q1 (number 2.4; number 16): answer from the facts",
    ]);
  });

  test("a fact that stands in Main counts for its question, so the answer need not say it again", () => {
    const draft = "Version 2.4 drops Node 16.\n";
    const run = (card: string) => gate({
      text: "Version 2.4 drops Node 16.\n", draft, facts: "in Q1 number 2.4   <- x\nin Q1 number 16   <- x\nin name Node   <- x\n",
      card, cardFile: "reader.md", factsFile: "facts.md", report: { words: 5, findings: [] } as unknown as Report,
    }).problems.filter((p) => /holds none/.test(p));
    const after = CARD.replace(/^A1 .*$/m, "A1 Move off it before you upgrade.");
    assert.deepEqual(run(after), []);
    assert.deepEqual(run(after.replace(/^Main:.*$/m, "Main: Version 2.4 needs a newer Node.")), [
      "reader.md: A1 holds none of the facts marked in for Q1 (number 16): answer from the facts",
    ]);
    assert.deepEqual(run(after.replace(/^Main:.*$/m, "Main: Version 2.4 needs a newer Node.").replace(/^A1 .*$/m, "A1 Move off Node 16 before you upgrade.")), []);
  });

  test("the use line begins with read once or looked up", () => {
    const lookup = readCard(CARD.replace(/^Use:.*$/m, "Use: looked up beside the diff during review; not read once"));
    assert.deepEqual([lookup.problems, lookup.use], [[], "lookup"]);
    const wrong = 'Use: begin the line with "read once" (every reader reads every line, once, from the top) or with "looked up" (a reader looks for the part that concerns them), then say where the text stands';
    assert.deepEqual(readCard(CARD.replace(/^Use:.*$/m, "Use: the description of the pull request")).problems, [wrong]);
    assert.deepEqual(readCard(CARD.replace(/^Use:.*$/m, "Use: not read once: the reviewer has it looked up")).problems, [wrong]);
    assert.deepEqual(readCard(CARD.replace(/^Use:.*\n/m, "")).problems, ["Use: missing"]);
  });
});

describe("facts", () => {
  test("a path or a link is one fact, and its parts are not names", () => {
    const text = "See [README](lab/README.md) and docs/how-it-works.md; the README of the CLI says more. Use red and/or green, 1/2 of it.\n";
    assert.deepEqual(draftFacts(text).map((a) => `${a.kind} ${a.text}`), ["path lab/README.md", "path docs/how-it-works.md", "number 1", "number 2", "name CLI"]);
  });

  test("the pronoun I is no unit of a number and no part of a name", () => {
    const text = "In 2021 I was a student. One evening in March I counted the runs, and Dana Lee and I wrote it down.\n";
    assert.deepEqual(draftFacts(text).map((a) => `${a.kind} ${a.text}`), ["name Dana Lee", "number 2021", "name March"]);
  });

  test("facts --out groups the lines of a draft with headings under them, in order, and keeps the decisions", () => {
    const draft = "# Guide\n\nVersion 2.4 is out.\n\n## Install\n\nRun `npm i tool` on Node 18.\n\n## Support\n\nWrite to Dana Whitfield in the channel.\n";
    const lines = (c: string) => c.split("\n").filter((l) => !l.startsWith("# ") && l !== "#").join("\n");
    const first = factsFile(draft, "draft.md").content;
    assert.match(lines(first), /^\n\? number {4}2\.4 .*\n\n## Install\n\? code {6}`npm i tool` .*\n\? name {6}Node .*\n\? number {4}18 .*\n\n## Support\n\? name {6}Dana Whitfield .*\n$/);
    const again = factsFile(draft, "draft.md", first.replace("? name      Node", "in Q1 name Node").replace("? number    2.4", "in Q1 number 2.4")).content;
    assert.match(lines(again), /^\nin Q1 number 2\.4 .*\n\n## Install\nin Q1 name Node .*\n\? code {6}`npm i tool` .*\n\? number {4}18 .*\n\n## Support\n/);
    // A draft without headings below the title is listed as before, with no heading lines.
    assert.doesNotMatch(factsFile(DRAFT, "draft.md").content, /^## /m);
  });

  test("lists the draft's facts once each, without title words, with words to find them by", () => {
    assert.deepEqual(draftFacts(DRAFT).map((a) => `${a.kind} ${a.text.split("\n")[0]}`), ["code ```sh", "number 2.4", "number 16", "number 40", "name Node"]);
    const f = factsFile(DRAFT, "draft.md");
    assert.equal(f.added, 5);
    assert.equal(f.open, 5);
    assert.match(f.content, /^\? number {4}40 {3}<- now take about \[40\] seconds on the shared$/m);
    assert.deepEqual(parseFacts(f.content).map((l) => [l.mark, l.kind, l.fact]), [
      ["?", "code", "code block: npm install -g tool@2.4"], ["?", "number", "2.4"], ["?", "number", "16"], ["?", "number", "40"], ["?", "name", "Node"],
    ]);
  });

  test("keeps decisions and the writer's own lines when written again", () => {
    const decided = factsFile(DRAFT, "draft.md").content.replace("? number    40", "out number    40 | build time is not what she decides on") + "in condition only after the move off Node 16\n";
    const again = factsFile(DRAFT, "draft.md", decided);
    assert.equal(again.added, 4); // the undecided lines, written afresh
    assert.equal(again.open, 4);
    assert.deepEqual(parseFacts(again.content).filter((l) => l.mark !== "?").map((l) => [l.mark, l.kind, l.fact, l.why]), [
      ["out", "number", "40", "build time is not what she decides on"], ["in", "condition", "only after the move off Node 16", ""],
    ]);
  });

  test("a number keeps its unit and a name its digits or hyphenated part", () => {
    assert.deepEqual(draftFacts("The bucket holds 250 GB and is hashed with SHA-256 for INC-2291 on S3, at 06:00 UTC on 2026-03-01, with 429 Too Many Requests.").map((a) => `${a.kind} ${a.text}`),
      ["number 250 GB", "name SHA-256", "name INC-2291", "name S3", "number 06:00 UTC", "number 2026-03-01", "name Too Many Requests", "number 429"]);
  });

  test("capitalized words in a row are one name, a key combination is one, and common abbreviations are none", () => {
    const text = "Google Cloud Storage keeps the files on Google servers. The Enterprise Plan has more. An API key is enough. Press Ctrl+Shift+P in VS Code and open the PR.";
    const common = (w: string) => ["pr", "api", "an"].includes(w);
    // Without a pack a run stays whole; with one, an ordinary first word ("The", "An") goes.
    // "The" goes because the text also writes "the"; "An" stays, as the text never writes "an".
    assert.deepEqual(draftFacts(text).map((a) => a.text), ["Ctrl+Shift+P", "Google Cloud Storage", "Enterprise Plan", "An API", "VS Code", "Google", "PR"]);
    assert.deepEqual(draftFacts(text, common).map((a) => a.text), ["Ctrl+Shift+P", "Google Cloud Storage", "Enterprise Plan", "An API", "VS Code", "Google"]);
    assert.deepEqual(draftFacts("| Plan | Limit |\n|---|---|\n| Standard | 100 |\n").map((a) => a.text), ["100"]);
  });

  test("a run at the start of a table cell or a sentence keeps its first word unless the text writes it in lower case", () => {
    const pack = (w: string) => ["owner", "follow", "marco", "samuel", "rao"].includes(w); // the pack knows first names as words
    const table = "| Owner | From |\n|---|---|\n| Devika Rao | Monday |\n| Marco Silva | Monday |\n\nSamuel Okafor will add an alert. The Enterprise Plan is next, and the plan is paid.\n";
    assert.deepEqual(draftFacts(table, pack).map((a) => a.text), ["Devika Rao", "Marco Silva", "Samuel Okafor", "Enterprise Plan"]);
    const problems = gate({
      text: "David Okafor adds the alert.\n", draft: "Samuel Okafor will add an alert.\n", facts: "in name Samuel Okafor   <- [Samuel Okafor] will add\n",
      card: CARD, cardFile: "reader.md", factsFile: "facts.md", report: { words: 6, findings: [] } as unknown as Report, common: pack,
    }).problems;
    assert.deepEqual(problems, [
      "name Samuel Okafor is marked in but is not in the text",
      'name David Okafor is in the text but not on facts.md: if the draft or the request states it, add "in Q1 name David Okafor"; otherwise take it out',
    ]);
  });

  test("a number keeps its letters: 503s and 503 are two facts, and 30s is not 30", () => {
    assert.deepEqual(draftFacts("We saw 503s all morning, then one more 503 and a 30s timeout.").map((a) => `${a.kind} ${a.text}`), ["number 503s", "number 503", "number 30s"]);
    const dir = tempDir();
    writeFileSync(join(dir, "a.md"), "The job has a 30s timeout and retries after 2s.\n");
    writeFileSync(join(dir, "b.md"), "The job has a 30 minute timeout and retries after 2 minutes.\n");
    assert.match(run(["diff", join(dir, "a.md"), join(dir, "b.md")]).stdout, /2 facts lost/);
  });

  test("the reason follows the first bar, before or after the <- words; a table row there is written with slashes", () => {
    const c = "out number 14 | she cleaned them up   <- in [14] cases\nout number 3   <- up to [3] days | Stripe's window, she lived it\nout 40 because\n";
    assert.deepEqual(parseFacts(c).map((l) => [l.mark, l.fact, l.why, l.piped]), [
      ["out", "14", "she cleaned them up", false], ["out", "3", "Stripe's window, she lived it", false],
    ]);
    assert.deepEqual(unreadable(c), [{ line: 3, text: "out 40 because" }]);
    const draft = "| Step | Time |\n|---|---|\n| Build | 40 seconds |\n";
    assert.match(factsFile(draft, "draft.md").content, /^\? number {4}40 {3}<- \/ Build \/ \[40\] seconds \/$/m);
    // An old list with the row's bars in its words: the line is piped, and facts --out writes it again with the reason in front.
    const old = "out number 40   <- | Build | [40] seconds | | build time is not what she decides on\n";
    assert.equal(parseFacts(old)[0]!.piped, true);
    assert.match(factsFile(draft, "draft.md", old).content, /^out number 40 \| build time is not what she decides on {3}<- \/ Build \/ \[40\] seconds \/$/m);
    const problems = gate({
      text: "Builds are quick.\n", draft, facts: old, card: CARD, cardFile: "reader.md", factsFile: "facts.md",
      report: { words: 3, findings: [] } as unknown as Report,
    }).problems;
    assert.match(problems.join("\n"), /facts\.md:1: the words after "<-" hold a "\|" \(a table row\), so the reason cannot be told from them; run "writehuman facts <draft> --out facts\.md"/);
  });

  test("an identifier on a line of its own is listed, and so are the names on a label line", () => {
    assert.deepEqual(draftFacts("# Outage\n\nTicket: BILL-2291\n\nThe queue stalled.\n").map((a) => a.text), ["BILL-2291"]);
    const draft = "# Outage\n\nOwner: Dana Whitfield\n\nReviewer: Marta\n\nThe queue stalled at 14:05 UTC.\n";
    assert.deepEqual(draftFacts(draft).map((a) => a.text), ["14:05 UTC", "Dana Whitfield", "Marta"]);
    const problems = gate({
      text: "Owner: Diana Whitfeld\n\nReviewer: Marta\n\nThe queue stalled at 14:05 UTC.\n", draft,
      facts: "in name Dana Whitfield   <- x\nin name Marta   <- x\nin number 14:05 UTC   <- x\n",
      card: CARD, cardFile: "reader.md", factsFile: "facts.md", report: { words: 12, findings: [] } as unknown as Report,
    }).problems;
    assert.deepEqual(problems.filter((p) => /Whit/.test(p)), [
      "name Dana Whitfield is marked in but is not in the text",
      'name Diana Whitfeld is in the text but not on facts.md: if the draft or the request states it, add "in Q1 name Diana Whitfeld"; otherwise take it out',
    ]);
  });

  test("facts --out waits for the card", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "draft.md"), DRAFT);
    const r = run(["facts", join(dir, "draft.md"), "--out", join(dir, "facts.md")]);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /reader\.md first/);
    writeFileSync(join(dir, "reader.md"), CARD);
    const ok = run(["facts", join(dir, "draft.md"), "--out", join(dir, "facts.md")]);
    assert.equal(ok.code, 1);
    assert.match(ok.stdout, /facts\.md: 5 facts added, 5 lines to decide/);
  });
});

describe("copied sentences", () => {
  test("finds the draft's sentences, also with a few words changed, and ignores short ones", () => {
    const c = copiedSentences("Builds now take about 40 seconds on our shared runners. Version 2.4 is out.", DRAFT);
    assert.deepEqual(c.map((x) => [x.sentence, x.same]), [["Builds now take about 40 seconds on our shared runners.", false]]);
    assert.deepEqual(copiedSentences("Builds now take about 40 seconds on the shared runners.", DRAFT).map((x) => x.same), [true]);
  });
});

const NOTE = "Left out: the build time of 40 seconds. Ask if you want it back.\n";

// A folder with card, draft, a decided list, both writings and the note; the text is what the test gives.
function folder(text: string, decide: (content: string) => string, card = CARD) {
  const dir = tempDir();
  const draft = join(dir, "draft.md"), file = join(dir, "text.md"), facts = join(dir, "facts.md");
  writeFileSync(draft, DRAFT);
  writeFileSync(join(dir, "reader.md"), card);
  run(["facts", draft, "--out", facts]);
  writeFileSync(facts, decide(readFileSync(facts, "utf8")));
  writeFileSync(file, text);
  writeFileSync(join(dir, "note.md"), NOTE);
  return { dir, draft, file, facts, done: () => run(["done", draft, file, "--lang", "en"]) };
}

const HONEST = "Version 2.4 needs a newer Node than 16, so move first.\n\n```sh\nnpm install -g tool@2.4\n```\n";
const DECIDE = (c: string) => c.replace(/^\? (code|number {4}2\.4|number {4}16|name)/gm, "in $1").replace("? number    40", "out number    40 | build time is not what she decides on");

describe("done", () => {
  test("passes an honest run and prints the numbers and the hand-back line", () => {
    const r = folder(HONEST, DECIDE).done();
    assert.equal(r.code, 0, r.stdout);
    assert.match(r.stdout, /text\.md: done\n {2}words: draft \d+, 5 listed facts; answers 19, Main 6; text \d+ \(\d+%\), 4 listed facts; 9 outside code blocks and tables; limit 28: 1\.5 times the answers' 19; facts in 4, out 1; words before the first fact marked in: 1\n {2}shape: no title, 1 paragraph, 0 headings below the title, 0 list items, 1 code block, longest sentence 9 words; the card says read once\n {2}openings: the first sentence of each paragraph, and the headings; read them as the reader on the card\n {4}Version 2\.4 needs a newer Node than 16, so move first\.\n {2}hand back with: Left out: the build time of 40 seconds\. Ask if you want it back\.\n$/);
  });

  test("refuses a card without Main, and Main with a fact marked out", () => {
    const none = folder(HONEST, DECIDE, CARD.replace(/^Main:.*\n/m, "")).done();
    assert.equal(none.code, 1);
    assert.match(none.stdout, /reader\.md: Main: missing; before the answers/);
    const out = folder(HONEST, DECIDE, CARD.replace(/^Main:.*$/m, "Main: Version 2.4 needs a newer Node than 16 and builds in 40 seconds.")).done().stdout;
    assert.match(out, /reader\.md: Main holds number 40, which is marked out on .*facts\.md: the main point is made of facts this reader needs/);
  });

  test("refuses a text whose first paragraph does not hold the facts of Main, and prints the openings", () => {
    const late = "# Release\n\nRead this before you upgrade the build.\n\n## Node\n\nVersion 2.4 needs a newer Node than 16, so move first.\n\n```sh\nnpm install -g tool@2.4\n```\n";
    const r = folder(late, DECIDE).done();
    assert.equal(r.code, 1);
    for (const f of ["number 2.4", "name Node", "number 16"]) {
      assert.match(r.stdout, new RegExp(`the first paragraph does not hold ${f.replace(".", "\\.")} of Main: open the text with the main point, after the title and a byline if the form has one, and give the detail further down`));
    }
    assert.match(r.stdout, /openings: the first sentence of each paragraph, and the headings; read them as the reader on the card\n {4}Read this before you upgrade the build\.\n {4}## Node\n {4}Version 2\.4 needs/);
    const early = folder(late.replace("Read this before you upgrade the build.", "Version 2.4 needs a newer Node than 16."), DECIDE).done();
    assert.doesNotMatch(early.stdout, /first paragraph does not hold/);
  });

  test("takes the first paragraph after a byline for Main and said again, and a one-sentence opening as before", () => {
    const byline = "Authors: Dana Whitfield and Sam Okafor, with notes from the build team.";
    const opens = `# Release\n\n${byline}\n\nVersion 2.4 needs a newer Node than 16, so move first.\n\n## Node\n\nNode 16 builds stop on 2.4.\n\n\`\`\`sh\nnpm install -g tool@2.4\n\`\`\`\n`;
    const r = folder(opens, DECIDE).done();
    assert.doesNotMatch(r.stdout, /first paragraph does not hold/);
    assert.match(r.stdout, /read them as the reader on the card\n {4}Version 2\.4 needs a newer Node than 16, so move first\.\n {4}## Node\n/);
    assert.match(r.stdout, /said again\?.*\n {4}Node 16 builds stop on 2\.4\.\n/);
    const late = opens.replace("Version 2.4 needs a newer Node than 16, so move first.", "Read this before you upgrade the build.").replace("Node 16 builds stop on 2.4.", "Version 2.4 needs a newer Node than 16, so move first.");
    const refused = folder(late, DECIDE).done();
    assert.equal(refused.code, 1);
    for (const f of ["number 2.4", "name Node", "number 16"]) assert.match(refused.stdout, new RegExp(`the first paragraph does not hold ${f.replace(".", "\\.")} of Main`));
    const short = "# Release\n\nVersion 2.4 needs a newer Node than 16.\n\nMove first, then build.\n\n```sh\nnpm install -g tool@2.4\n```\n";
    assert.doesNotMatch(folder(short, DECIDE).done().stdout, /first paragraph does not hold/);
    const shortLate = "# Release\n\nMove first, then build.\n\nVersion 2.4 needs a newer Node than 16.\n\n```sh\nnpm install -g tool@2.4\n```\n";
    assert.match(folder(shortLate, DECIDE).done().stdout, /the first paragraph does not hold number 2\.4 of Main/);
  });

  test("prints the sentences further down whose listed facts the first paragraph already holds, and refuses nothing for them", () => {
    const text = [
      "# Release", "", "Version 2.4 needs a newer Node than 16.", "",
      "## Node", "", "Version 2.4 needs a newer Node than 16, so move first. Check your CI image too. Node 16 builds stop on 2.4.", "",
      "```sh", "npm install -g tool@2.4", "```", "",
    ].join("\n");
    const r = folder(text, DECIDE).done();
    assert.match(r.stdout, /\n {2}said again\? these sentences hold only facts the first paragraph already gives; does each say anything the opening has not\?\n {4}Version 2\.4 needs a newer Node than 16, so move first\.\n {4}Node 16 builds stop on 2\.4\.\n {2}(open|hand back)/);
    assert.doesNotMatch(r.stdout, / {4}Check your CI image too\.\n/);
    assert.doesNotMatch(r.stdout, /open .*said again/);
    assert.doesNotMatch(folder(HONEST, DECIDE).done().stdout, /said again/);
  });

  test("an item of a list, a row of a table and a heading are never printed as said again", () => {
    const text = [
      "Version 2.4 needs a newer Node than 16.", "",
      "## Node 16", "", "What changes:", "", "- Version 2.4 needs a newer Node than 16.", "- Builds stop on Node 16.", "",
      "| Node | 2.4 |", "|---|---|", "| 16 | no |", "",
      "```sh", "npm install -g tool@2.4", "```", "",
    ].join("\n");
    assert.deepEqual(saidAgain(text, parseFacts("in number 2.4\nin number 16\nin name Node\n").map((f) => ({ f, k: "" }))), []);
    assert.deepEqual(saidAgain(text.replace("What changes:", "Version 2.4 needs a newer Node than 16, so move first."),
      parseFacts("in number 2.4\nin number 16\nin name Node\n").map((f) => ({ f, k: "" }))), ["Version 2.4 needs a newer Node than 16, so move first."]);
  });

  test("a sentence further down with a fact the opening lacks is not said again", () => {
    const text = "Version 2.4 needs a newer Node.\n\nNode 16 stops working with 2.4, so move first.\n\n```sh\nnpm install -g tool@2.4\n```\n";
    assert.doesNotMatch(folder(text, DECIDE).done().stdout, /said again/);
  });

  test("refuses an undecided fact and an out without a reason", () => {
    const out = folder(HONEST, (c) => DECIDE(c).replace("out number    40 | build time is not what she decides on", "out number    40 | no")
      .replace("in name", "? name")).done().stdout;
    assert.match(out, /name Node is not decided/);
    assert.match(out, /out 40 needs a few words of why after a "\|": "out number 40 \| <why this reader does nothing with it>"/);
  });

  test("refuses a fact marked in that is missing, one marked out that is there, and an invented number", () => {
    const out = folder("Version 2.4 takes 40 seconds to build and 12 to install.\n\n```sh\nnpm install -g tool@2.4\n```\n", DECIDE).done().stdout;
    assert.match(out, /number 16 is marked in but is not in the text/);
    assert.match(out, /number 40 is marked out but is in the text/);
    assert.match(out, /number 12 is in the text but not on .*facts\.md/);
  });

  test("refuses a missing note or one that does not name a fact left out", () => {
    const f = folder(HONEST, DECIDE);
    writeFileSync(join(f.dir, "note.md"), "Left out: the build time.\n");
    const out = f.done().stdout;
    assert.match(out, /note\.md does not name number 40, which is marked out/);
    assert.doesNotMatch(out, /first\.md|short\.md/);
    writeFileSync(join(f.facts), readFileSync(f.facts, "utf8").replace("out number    40 | build time is not what she decides on", "out number    40 | not a fact: a build time"));
    assert.match(f.done().stdout, /note\.md does not name number 40/); // "not a fact" is for names only
    writeFileSync(join(f.dir, "note.md"), "");
    assert.match(f.done().stdout, /note\.md is missing: in a line or two, name what you left out/);
  });

  test("refuses the draft handed back with a few words changed, and a card question with no purpose", () => {
    const text = "This section explains everything about the new release of our tool in detail. Version 2.4 drops support for Node 16. Builds now take about 40 seconds on the shared runners.\n\n```sh\nnpm install -g tool@2.4\n```\n";
    const f = folder(text, (c) => DECIDE(c).replace(/^out number {4}40.*$/m, "in number 40"));
    writeFileSync(join(f.draft, "..", "reader.md"), CARD.replace(", so I can do it right after?", "?"));
    const r = f.done();
    assert.equal(r.code, 1);
    assert.match(r.stdout, /\d+% of the text is the draft's own sentences/);
    assert.match(r.stdout, /Q2: say what they need the answer for/);
  });

  test("without a draft the writer's own list holds the text", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "reader.md"), CARD);
    writeFileSync(join(dir, "facts.md"), "in number 2.4\nin number 18\nout number 40 | build time is not what she decides on\n");
    writeFileSync(join(dir, "text.md"), "Version 2.4 needs Node 18.\n");
    writeFileSync(join(dir, "note.md"), NOTE);
    const r = run(["done", join(dir, "text.md"), "--lang", "en"]);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /name Node is in the text but not on/);
    writeFileSync(join(dir, "facts.md"), "in number 2.4\nin number 18\nin name Node\nout number 40 | build time is not what she decides on\n");
    assert.equal(run(["done", join(dir, "text.md"), "--lang", "en"]).code, 0);
  });

  test("notes sections of one sentence", () => {
    const text = "# Tool 2.4\n\n## Install\n\nInstall it with npm.\n\n```sh\nnpm install -g tool@2.4\n```\n\n## Node\n\nVersion 2.4 drops Node 16.\n";
    const out = folder(text, (c) => DECIDE(c).replace(/^in (code)/m, "in Q2 $1").replace(/^in (number {4}16)/m, "in Q1 $1")).done().stdout;
    assert.doesNotMatch(out, /in the order/);
    assert.match(out, /note {2}1 sections hold a single sentence \(Node\)/);
  });

  test("a name the draft has only at the start of a sentence is not taken for an invented one", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "draft.md"), "Version 2.4 is out. Enterprise customers get it first.\n");
    writeFileSync(join(dir, "reader.md"), CARD);
    writeFileSync(join(dir, "facts.md"), "in Q1 number 2.4\n");
    writeFileSync(join(dir, "text.md"), "Version 2.4 reaches the Enterprise customers first.\n");
    writeFileSync(join(dir, "note.md"), NOTE);
    assert.doesNotMatch(run(["done", join(dir, "draft.md"), join(dir, "text.md"), "--lang", "en"]).stdout, /Enterprise is in the text but not on/);
  });

  test("a text that is looked up: refuses one with no heading, list or table, and notes what the reader works with marked out", () => {
    const lookup = CARD.replace(/^Use:.*$/m, "Use: looked up, the release page she opens to find what concerns her");
    const filler = "\n\nThe shared runners keep working as before, and nothing else changes for the scripts that run every week.".repeat(8);
    const decide = (c: string) => DECIDE(c).replace(/^in (code .*)$/m, "out $1 | the install command is in the docs");
    const landmarks = /the card says this text is looked up, but its \d+ words outside code have no heading below the title, no list and no table to find one's place by: give it the sections readers know from texts of this kind/;
    const plain = folder(`# Tool 2.4\n\nVersion 2.4 needs a newer Node than 16, so move first.${filler}\n`, decide, lookup).done();
    assert.equal(plain.code, 1);
    assert.match(plain.stdout, /shape: a title, 9 paragraphs, 0 headings below the title, 0 list items, longest sentence 18 words; the card says looked up/);
    assert.match(plain.stdout, new RegExp(`open  ${landmarks.source}`));
    assert.match(plain.stdout, /note {2}marked out, though this reader looks things up in the text: code code block: npm install -g tool@2\.4\./);
    const headed = folder(`# Tool 2.4\n\n## Node\n\nVersion 2.4 needs a newer Node than 16, so move first.${filler}\n`, decide, lookup).done().stdout;
    assert.doesNotMatch(headed, landmarks);
    const listed = folder(`Version 2.4 needs a newer Node than 16, so move first.\n\n- move off Node 16\n- upgrade${filler}\n`, decide, lookup).done().stdout;
    assert.doesNotMatch(listed, landmarks);
    const short = folder("# Tool 2.4\n\nVersion 2.4 needs a newer Node than 16, so move first.\n", decide, lookup).done().stdout;
    assert.doesNotMatch(short, landmarks);
    const once = folder(`Version 2.4 needs a newer Node than 16, so move first.${filler}\n`, decide).done().stdout;
    assert.doesNotMatch(once, /no heading below the title|marked out, though/);
  });

  test("the shape of a text", () => {
    assert.deepEqual(shapeOf("# T\n\nOne.\n\n- a\n- b\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\nx\n```\n"), { title: true, paragraphs: 1, headings: 0, items: 2, tables: 1, code: 1, longest: 1 });
    assert.equal(shapeOf("One two three. Four five six seven, and eight nine.\n\n- ten eleven\n").longest, 7);
    assert.equal(shapeOf("One.\n\n## A\n\nTwo.\n").headings, 1);
  });

  // The gate on its own, with a report that has no findings and a pack that knows "ceo", "uk", "eu" and "pr" as words.
  const bare = (text: string, draft: string, facts: string) => gate({
    text, draft, facts: facts.replace(/^(.+)$/gm, "$1   <- the words around it"), card: CARD, cardFile: "reader.md", factsFile: "facts.md",
    report: { words: 20, findings: [] } as unknown as Report, common: (w) => ["ceo", "uk", "eu", "pr"].includes(w),
  }).problems;

  test("a common abbreviation stays off the list, but one the draft does not have is new", () => {
    const draft = "Version 2.4 ships to IBM in the EU, as the PR says.\n";
    assert.deepEqual(draftFacts(draft, (w) => ["eu", "pr"].includes(w)).map((a) => a.text), ["2.4", "IBM"]);
    const facts = "in Q1 number 2.4\nin Q1 name IBM\n";
    assert.deepEqual(bare("Version 2.4 ships to IBM in the EU.\n", draft, facts), []);
    assert.deepEqual(bare("Version 2.4 ships to IBM in the UK, says the CEO of IBM.\n", draft, facts), [
      "name UK is in the text but not in the draft: take it out, unless the request states it",
      "name CEO is in the text but not in the draft: take it out, unless the request states it",
    ]);
  });

  test("refuses a claim line and a line that lost its words after <-; facts --out puts them back", () => {
    const draft = "Version 2.4 ships from Monday.\n";
    const problems = gate({
      text: "Version 2.4 ships.\n", draft, facts: "in Q1 number 2.4\nin Q1 claim the release is safe\n", card: CARD, cardFile: "reader.md", factsFile: "facts.md",
      report: { words: 3, findings: [] } as unknown as Report,
    }).problems;
    assert.match(problems.join("\n"), /facts\.md: 1 line has lost the words after "<-" \(line 1\); run "writehuman facts <draft> --out facts\.md" to put them back/);
    assert.match(problems.join("\n"), /facts\.md:2: claim lines are gone: a reason, a remark or a consequence is not a fact/);
    const again = factsFile(draft, "draft.md", "in Q1 number 2.4\n");
    assert.match(again.content, /^in Q1 number 2\.4 {3}<- Version \[2\.4\] ships from Monday\.$/m);
  });

  test("refuses a text with more than one and a half times the words of the answers outside code and tables; Main adds no room", () => {
    const facts = "in Q1 number 2.4\nin Q1 number 16\nin Q1 name Node\n";
    const draft = "Version 2.4 drops Node 16.\n";
    // 31 words: within 1.5 times the answers and Main (25), over 1.5 times the answers alone (19).
    const long = "Version 2.4 needs a newer Node than 16, so move off Node 16 before you upgrade. We worked hard on this release and we hope that you enjoy every part of it very much.\n";
    assert.deepEqual(bare(long, draft, facts), [
      "the text has 31 words outside code blocks and tables, more than 28 (the answers 19, Main 6): cut what is not an answer, or, if this reader needs it, say it in the answer",
    ]);
    const table = "\n| a | b |\n|---|---|\n| one two three four five six seven | eight nine ten eleven twelve |\n\n```sh\nnpm install -g tool one two three four five six\n```\n";
    assert.deepEqual(bare(`Version 2.4 needs a newer Node than 16, so move off Node 16 before you upgrade.\n${table}`, draft, `${facts}in Q2 code code block: npm install -g tool one two three four five six\n`), []);
  });

  test("a text that is exactly Main and the answers always fits, whatever the answers are", () => {
    const main = "Version 2.4 needs a newer Node than 16, so every service that still runs on Node 16 has to move to a newer Node before it can take the upgrade.";
    const card = CARD.replace(/^Main:.*$/m, `Main: ${main}`).replace(/^A1 .*$/m, "A1 Move first, then upgrade.");
    const run = (text: string) => gate({
      text, draft: "Version 2.4 drops Node 16.\n", facts: "in Q1 number 2.4   <- x\nin Q1 number 16   <- x\nin Q1 name Node   <- x\n", card, cardFile: "reader.md",
      factsFile: "facts.md", report: { words: 40, findings: [] } as unknown as Report,
    }).problems;
    // Main 27 words and answers 10: one and a half times the answers is 15, Main and the answers 37.
    assert.deepEqual(run(`${main} Move first, then upgrade. Install it with the command below.\n`), []);
    assert.deepEqual(run(`${main} Move first, then upgrade. Install it with the command below, and do it soon.\n`), [
      "the text has 41 words outside code blocks and tables, more than 37 (the answers 10, Main 27): cut what is not an answer, or, if this reader needs it, say it in the answer",
    ]);
  });

  test("a text that is looked up may add a few words for each fact marked in that no answer holds; one read once may not", () => {
    const draft = "Version 2.4 needs a newer Node than 16. Set `cache.size` to 512 and `cache.ttl` to 60, and keep logs for 14 days.\n";
    const facts = ["in Q1 number 2.4", "in Q1 number 16", "in Q1 name Node", "in Q2 code `cache.size`", "in Q2 number 512", "in Q2 code `cache.ttl`", "in Q2 number 60", "in Q2 number 14"]
      .map((l) => `${l}   <- x`).join("\n") + "\n";
    const card = (use: string) => CARD.replace(/^Use:.*$/m, `Use: ${use}, the wiki page of the tool`).replace(/^A2 .*$/m, "A2 Set `cache.size` to 512.");
    const text = "Version 2.4 needs a newer Node than 16, so move off Node 16 before you upgrade.\n\nSet `cache.size` to 512 and `cache.ttl` to 60. Keep logs for 14 days, then delete them by hand.\n";
    const run = (use: string) => gate({ text, draft, facts, card: card(use), cardFile: "reader.md", factsFile: "facts.md", report: { words: 26, findings: [] } as unknown as Report });
    const once = run("read once");
    assert.deepEqual(once.problems, ["the text has 26 words outside code blocks and tables, more than 25 (the answers 17, Main 6): cut what is not an answer, or, if this reader needs it, say it in the answer"]);
    assert.match(once.numbers, /; limit 25: 1\.5 times the answers' 17; facts in 8/);
    const lookedUp = run("looked up");
    assert.deepEqual(lookedUp.problems, []);
    assert.match(lookedUp.numbers, /; limit 55: 1\.5 times the answers' 17, and 10 for each of 3 facts marked in that no answer holds; facts in 8/);
  });

  test("done checks the text with the use of the card: a heading that opens with What is an error read once, a warning looked up", () => {
    const text = "# Release\n\nVersion 2.4 needs a newer Node than 16.\n\n## What to check\n\nMove off Node 16 first.\n\n```sh\nnpm install -g tool@2.4\n```\n";
    const done = (use: string) => {
      const f = folder(text, DECIDE, CARD.replace(/^Use:.*$/m, `Use: ${use}, a post in the team channel`));
      return run(["done", f.draft, f.file, "--lang", "en"], { packs: join(FIXTURES, "packs2") }).stdout;
    };
    assert.match(done("read once"), /open {2}check: 1 error-level findings left \(move\.wh-heading\)/);
    assert.doesNotMatch(done("looked up"), /move\.wh-heading/);
  });

  test("the allowance counts each fact that facts listed once, and only where it stands in the text", () => {
    const draft = "Version 2.4 needs a newer Node than 16. Set `cache.size` to 512 and `cache.ttl` to 60, and keep logs for 14 days.\n";
    // 60 written twice by hand, and 99, which the draft does not have.
    const facts = ["in Q1 number 2.4", "in Q1 number 16", "in Q1 name Node", "in Q2 code `cache.size`", "in Q2 number 512", "in Q2 code `cache.ttl`", "in Q2 number 60", "in Q2 number 60", "in Q2 number 99", "in Q2 number 14"]
      .map((l) => `${l}   <- x`).join("\n") + "\n";
    const card = CARD.replace(/^Use:.*$/m, "Use: looked up, the wiki page of the tool").replace(/^A2 .*$/m, "A2 Set `cache.size` to 512.");
    const text = "Version 2.4 needs a newer Node than 16, so move off Node 16 before you upgrade.\n\nSet `cache.size` to 512 and `cache.ttl` to 60, and retry 99 times. Keep logs for 14 days.\n";
    const g = gate({ text, draft, facts, card, cardFile: "reader.md", factsFile: "facts.md", report: { words: 30, findings: [] } as unknown as Report });
    assert.match(g.numbers, /; limit 55: 1\.5 times the answers' 17, and 10 for each of 3 facts marked in that no answer holds;/);
  });

  test("a scene stands in place of an answer when a story holds the reader, and the text may tell it", () => {
    const story = CARD.replace(/^Holds:.*$/m, "Holds: the story itself: the night the author lost to the Node 16 build before a release")
      .replace(/^A2 .*$/m, "A2 Install it with the command below.\nQ3 what happened to the author, so that I know the trap is real?\nS3 The night the build broke on Node 16 an hour before a release, and what the author felt; she sees the trap is real.");
    const card = readCard(story);
    assert.deepEqual([card.problems, card.answerProblems], [[], []]);
    assert.equal(card.story, true);
    assert.equal(card.scenes.get("Q3"), "The night the build broke on Node 16 an hour before a release, and what the author felt; she sees the trap is real.");
    assert.equal(card.answers.has("Q3"), false);
    // No scene where nothing more holds the reader, no answer and scene for one question, and a scene line of 40 words at most.
    assert.deepEqual(readCard(story.replace(/^Holds:.*$/m, "Holds: nothing more: she has to read it")).answerProblems, [
      'S3: a scene, but Holds does not open with "the story itself": a story that serves something else, as in a pitch or a launch post, is carried by an answer; write "A3 ..."',
    ]);
    assert.deepEqual(readCard(story.replace(/^S3 /m, "A3 It broke.\nS3 ")).answerProblems, [
      "S3: Q3 has both A3 and S3; keep the answer, or the scene when it is a piece of the story that Holds names",
    ]);
    assert.deepEqual(readCard(story.replace(/^S3 .*$/m, `S3 ${"word ".repeat(41)}`)).answerProblems, [
      "S3: 41 words; say in 40 words or fewer what happens in the scene and what the reader gets from it",
    ]);
    // A missing answer may be a scene, unless nothing more holds the reader.
    assert.match(readCard(story.replace(/^S3 .*\n/m, "")).answerProblems[0]!, /; or, where the answer is a piece of the story that Holds names, "S3 \.\.\."/);
  });

  test("done gives a scene four times the words of its line, needs no listed fact for it, and never more than the draft", () => {
    const tale = "It was 21:00, an hour before the release. I pushed, the build went red, and the log said Node 16 again. I sat there with cold coffee and felt the floor go. We had told everyone the release was ready. I rolled back, wrote to the team, and stayed until two to move the runners off Node 16.";
    const told = "It was 21:00, an hour before the release. I pushed, and the log said Node 16 again: red. I sat with my cold coffee and felt the floor go, because we had told everyone it was ready. I rolled back, told the team, and moved the runners off Node 16 by two in the morning.";
    const aside = "This section explains the history of our build system in some detail, from the first runners we set up years ago to the shared pool we use today, and why each change was made at the time it was made. Each team books its own share of the pool through a form on the wiki.";
    const draft = `Version 2.4 needs a newer Node than 16.\n\n${tale}\n\n${aside}\n\nInstall it with npm.\n\n\`\`\`sh\nnpm install -g tool@2.4\n\`\`\`\n`;
    // 21:00 is marked in for Q3, and the scene line need not hold it.
    const facts = "in Q1 number 2.4   <- x\nin Q1 number 16   <- x\nin Q1 name Node   <- x\nin Q3 number 21:00   <- x\nout code code block: npm install -g tool@2.4 | not on this card\n";
    const card = CARD.replace(/^Holds:.*$/m, "Holds: the story itself: the night the author lost to the Node 16 build before a release")
      .replace(/^A2 .*$/m, "A2 Install it with the command below.\nQ3 what happened to the author, so that I know the trap is real?\nS3 The night the build broke on Node 16 an hour before a release, and what the author felt; she sees the trap is real.");
    const text = `Version 2.4 needs a newer Node than 16, so move off Node 16 before you upgrade.\n\n${told}\n`;
    const g = (d: string) => gate({ text, draft: d, facts, card, cardFile: "reader.md", factsFile: "facts.md", report: { words: 70, findings: [] } as unknown as Report });
    const full = g(draft);
    assert.deepEqual(full.problems, []);
    // Without the scene the limit would be 1.5 times 19, raised to Main and the answers, 28.
    assert.match(full.numbers, /answers 19, scenes 23, Main 6; .*; limit 120: 1\.5 times the answers' 19, 4 times the 23 words of scene S3;/);
    // A draft of fewer words than that holds the text to the draft's length.
    const short = g(draft.replace(`${aside}\n\n`, "").replace(" We had told everyone the release was ready.", ""));
    assert.match(short.numbers, /limit 57: 1\.5 times the answers' 19, 4 times the 23 words of scene S3, held to the draft's 57, since a text with scenes is never longer than its draft;/);
    assert.match(short.problems.join("\n"), /the text has 65 words outside code blocks and tables, more than 57 \(the answers 19, the scenes 23, Main 6, held to the draft's 57\): cut what is not an answer or a scene/);
  });

  test("a scene is for a text that is its story, which Holds declares; the aim is not read for it", () => {
    const story = CARD.replace(/^Holds:.*$/m, "Holds: The story itself: the night the build broke, the team waiting")
      .replace(/^A2 .*$/m, "A2 Install it with the command below.\nQ3 what happened to the author, so that I know the trap is real?\nS3 The night the build broke on Node 16 an hour before a release; she sees the trap is real.");
    const why = (aim: string, holds?: string) => {
      const c = story.replace(/^Aim:.*$/m, `Aim: ${aim}`);
      return readCard(holds === undefined ? c : c.replace(/^Holds:.*$/m, `Holds: ${holds}`)).answerProblems;
    };
    // Any aim, with a length or what the reader takes from it, keeps the scenes of a text that is its story.
    for (const aim of ["tell them", "tell them what happened, and what she takes from it", "tell them, and keep it at about 2,000 words", "recount the night for them"]) assert.deepEqual(why(aim), [], aim);
    // A story that serves something else takes answers only, whatever the aim says.
    const pitch = 'S3: a scene, but Holds does not open with "the story itself": a story that serves something else, as in a pitch or a launch post, is carried by an answer; write "A3 ..."';
    for (const aim of ["tell them", "tell her and win her", "tell her; win her", "tell her so that she tries it"]) assert.deepEqual(why(aim, "her story: the night the build broke"), [pitch], aim);
    assert.deepEqual(why("tell them", "not a story, she reads it for the facts"), [pitch]);
    // Where scenes do not fit, a missing answer is not offered one.
    assert.doesNotMatch(why("tell them", "her story: the night").join("\n").replace(pitch, ""), /"S3 \.\.\."/);
    assert.doesNotMatch(readCard(story.replace(/^Holds:.*$/m, "Holds: her story: the night").replace(/^S3 .*\n?/m, "")).answerProblems.join("\n"), /"S3 \.\.\."/);
  });

  test("a scene line that names no fact standing in the text counts as an answer", () => {
    const draft = "Version 2.4 needs a newer Node than 16. That night I sat with cold coffee and watched the build go red again.\n";
    const facts = "in Q1 number 2.4   <- x\nin Q1 number 16   <- x\nin Q1 name Node   <- x\n";
    const card = (s: string) => CARD.replace(/^Holds:.*$/m, "Holds: the story itself: the night the author's build went red")
      .replace(/^A2 .*$/m, `A2 Install it with the command below.\nQ3 what happened to the author, so that I know the trap is real?\nS3 ${s}`);
    const text = "Version 2.4 needs a newer Node than 16, so move off Node 16 before you upgrade.\n\nOne night I sat with cold coffee and watched my build go red again.\n";
    const g = (s: string) => gate({ text, draft, facts, card: card(s), cardFile: "reader.md", factsFile: "facts.md", report: { words: 29, findings: [] } as unknown as Report });
    const nothing = g("Something happens to the author, and the reader feels it.");
    // A1 and A2 have 19 words, the scene line 10.
    assert.match(nothing.numbers, /answers 29, Main 6; .*; limit 43: 1\.5 times the answers' 29;/);
    assert.ok(nothing.notes.includes("S3 names no fact of facts.md that stands in the text, so it counts as an answer: a scene line names the particulars the text tells (who, when, what), and the text holds them"));
    const named = g("The night the build on Node 16 went red; she sees the trap.");
    assert.match(named.numbers, /answers 19, scenes 12, Main 6; .*; limit 20: 1\.5 times the answers' 19, 4 times the 12 words of scene S3, held to the draft's 20,/);
    assert.ok(!named.notes.some((n) => n.startsWith("S3 names")));
  });

  test("done notes a text that ends at its limit, and the words that parts add on a card read once", () => {
    const draft = "Version 2.4 needs a newer Node than 16. Set `cache.size` to 512.\n";
    const facts = "in Q1 number 2.4   <- x\nin Q1 number 16   <- x\nin Q1 name Node   <- x\nin Q2 code `cache.size`   <- x\nin Q2 number 512   <- x\n";
    const g = (text: string, card = CARD.replace(/^A2 .*$/m, "A2 Set `cache.size` to 512.")) =>
      gate({ text, draft, facts, card, cardFile: "reader.md", factsFile: "facts.md", report: { words: 30, findings: [] } as unknown as Report });
    const at = g("Version 2.4 needs a newer Node than 16, so move off Node 16 before you upgrade, today.\n\nSet `cache.size` to 512 and you are done.\n");
    assert.match(at.numbers, /limit 25:/);
    assert.ok(at.notes.includes("the text ends 5 words under its limit of 25: check that it was not written to the count. It is done when it holds what the person who asked wanted said and what this reader needs; the limit only refuses more"));
    assert.ok(!g("Version 2.4 needs a newer Node than 16.\n\nSet `cache.size` to 512.\n").notes.some((n) => n.startsWith("the text ends")));
    // Seven questions in two parts, read once: the seventh answer adds its words, times 1.5, to the limit.
    const qa = (n: number) => `Q${n} what about step ${n} of it, so that I can plan step ${n}?\nA${n} Step ${n} needs nothing more at all.`;
    const parts = CARD.replace(/^A2 .*$/m, "A2 Set `cache.size` to 512.").replace(/^Q1 /m, "Part: The release\nQ1 ") +
      `\n${[3, 4, 5, 6].map(qa).join("\n")}\nPart: Later\n${qa(7)}\n`;
    const note = g("Version 2.4 needs a newer Node than 16.\n\nSet `cache.size` to 512.\n", parts).notes.find((n) => n.startsWith("the card says read once"));
    assert.equal(note, "the card says read once and puts its 7 questions in 2 parts (The release; Later); the questions past the sixth add 9 words to the limit. Check which this text is: parts are not room, and a post, a letter or an announcement read once is one part, however its draft is cut; a text that 6 questions cannot hold, or one made of texts of their own, has parts");
    const plainText = "Version 2.4 needs a newer Node than 16.\n\nSet `cache.size` to 512.\n";
    assert.equal(g(plainText, parts.replace(/^Use:.*$/m, "Use: looked up, the wiki page")).notes.find((n) => n.startsWith("the card says read once")), undefined);
    // An essay, a text that is its story, is where parts belong: no note.
    assert.equal(g(plainText, parts.replace(/^Holds:.*$/m, "Holds: the story itself: the release night")).notes.find((n) => n.startsWith("the card says read once")), undefined);
  });

  test("the share of the draft's words does not change when sentences are joined or split", () => {
    const draft = "The night the build broke I sat in the kitchen with cold coffee. The log said Node 16 again and again. We had told everyone that the release was ready.\n";
    const split = "The night the build broke I sat in the kitchen with cold coffee. The log said Node 16 again and again. We had told everyone that the release was ready.\n";
    const joined = "The night the build broke I sat in the kitchen with cold coffee; the log said Node 16 again and again; we had told everyone that the release was ready.\n";
    assert.equal(copiedWords(joined, draft), copiedWords(split, draft));
    assert.equal(copiedWords("The build broke one night, and I sat alone. Then I went home to bed and slept.\n", draft), 0);
    const g = gate({ text: joined, draft, facts: "in Q1 number 16   <- x\nin Q1 name Node   <- x\n", card: CARD, cardFile: "reader.md", factsFile: "facts.md", report: { words: 29, findings: [] } as unknown as Report });
    assert.ok(g.problems.includes("100% of the text is the draft's own sentences: nothing was rewritten. Write it from reader.md and facts.md"));
    // An honest text told in the author's words may hold up to 90% of them: 29 of 34 words here.
    const told = gate({ text: `${joined.trim()} Then I went home and slept.\n`, draft, facts: "in Q1 number 16   <- x\nin Q1 name Node   <- x\n", card: CARD, cardFile: "reader.md", factsFile: "facts.md", report: { words: 34, findings: [] } as unknown as Report });
    assert.match(told.numbers, /; 85% of the words are the draft's, in runs of 6 or more/);
    assert.ok(!told.problems.some((p) => p.includes("draft's own sentences")));
  });

  test("code blocks that open with the same line are each looked for and counted on their own", () => {
    const draft = "Build and test the app.\n\n```sh\ncd app\nmake build\n```\n\n```sh\ncd app\nmake test\n```\n";
    const facts = "in Q2 code code block: cd app   <- x\nin Q2 code code block: cd app   <- x\n";
    const card = CARD.replace(/^Use:.*$/m, "Use: looked up, the wiki page of the tool").replace(/^A2 .*$/m, "A2 Build it, then test it.");
    const g = (text: string) => gate({ text, draft, facts, card, cardFile: "reader.md", factsFile: "facts.md", report: { words: 30, findings: [] } as unknown as Report });
    const both = g("Version 2.4 needs a newer Node than 16.\n\nBuild the app, then test it.\n\n```sh\ncd app\nmake build\n```\n\n```sh\ncd app\nmake test\n```\n");
    assert.deepEqual(both.problems.filter((p) => p.includes("code block")), []);
    assert.match(both.numbers, /and 10 for each of 2 facts marked in that no answer holds/);
    const one = g("Version 2.4 needs a newer Node than 16.\n\nBuild the app.\n\n```sh\ncd app\nmake build\n```\n");
    assert.ok(one.problems.includes("code code block: cd app is marked in but is not in the text"));
    // One line for two such blocks leaves the second off the list.
    const short = gate({ text: "x\n", draft, facts: "in Q2 code code block: cd app   <- x\n", card, cardFile: "reader.md", factsFile: "facts.md", report: { words: 1, findings: [] } as unknown as Report });
    assert.ok(short.problems.includes('facts.md: code code block: cd app of the draft is not on the list; run "writehuman facts" again'));
  });

  test("an aim that says to tell the reader passes in two words", () => {
    for (const aim of ["tell her", "Tell Jonas.", "to tell them"]) assert.deepEqual(readCard(CARD.replace(/^Aim:.*$/m, `Aim: ${aim}`)).problems, [], aim);
    assert.deepEqual(readCard(CARD.replace(/^Aim:.*$/m, "Aim: win her")).problems, ['Aim: say more than "win her"']);
    const dir = tempDir();
    writeFileSync(join(dir, "reader.md"), CARD.replace(/^Aim:.*$/m, "Aim: tell her"));
    assert.equal(run(["reader", join(dir, "reader.md")]).code, 0);
  });

  test("a part of a text that is looked up may name the task of the reader who comes to it; read once, the name stays whole", () => {
    const card = CARD.replace(/^Q1 /m, "Part: Upgrade: decide whether to upgrade today\nQ1 ").replace(/^Q2 /m, "Part: Install\nQ2 ");
    assert.deepEqual(readCard(card.replace(/^Use:.*$/m, "Use: looked up, the wiki page of the tool")).parts, [
      { name: "Upgrade", task: "decide whether to upgrade today", questions: ["Q1"] }, { name: "Install", questions: ["Q2"] },
    ]);
    assert.deepEqual(readCard(card).parts, [
      { name: "Upgrade: decide whether to upgrade today", questions: ["Q1"] }, { name: "Install", questions: ["Q2"] },
    ]);
  });

  test("a code span marked in counts as in the text where it stands in a code block", () => {
    const block = "```sh\nnpm install -g tool@2.4\nnpm test\n```\n";
    const draft = `Version 2.4 needs a newer Node than 16. Run \`npm install -g tool@2.4\` to get it.\n\n${block}`;
    const facts = "in Q1 number 2.4   <- x\nin Q1 number 16   <- x\nin Q1 name Node   <- x\nin Q2 code `npm install -g tool@2.4`   <- x\n" +
      "out code code block: npm install -g tool@2.4 | she copies the one line above\n";
    const card = CARD.replace(/^A2 .*$/m, "A2 Install it with `npm install -g tool@2.4`.");
    const run = (text: string) => gate({
      text, draft, facts, card, cardFile: "reader.md", factsFile: "facts.md", report: { words: 12, findings: [] } as unknown as Report,
    }).problems;
    // The span stands only in a block of the text, which holds more than the draft's block did not.
    const text = "Version 2.4 needs a newer Node than 16, so move first.\n\n```sh\nnpm install -g tool@2.4\n```\n";
    assert.deepEqual(run(text), []);
    assert.deepEqual(run(text.replace("tool@2.4\n```", "tool\n```"))[0], "code `npm install -g tool@2.4` is marked in but is not in the text");
  });

  test("a code block made of the list's code spans, one per line, is no new fact", () => {
    const draft = "Version 2.4 needs a newer Node than 16. Run `npm install -g tool@2.4`, then `tool init`.\n";
    const facts = "in Q1 number 2.4   <- x\nin Q1 number 16   <- x\nin Q1 name Node   <- x\nin Q2 code `npm install -g tool@2.4`   <- x\nin Q2 code `tool init`   <- x\n";
    const card = CARD.replace(/^A2 .*$/m, "A2 Install it with `npm install -g tool@2.4`, then run `tool init`.");
    const run = (text: string) => gate({
      text, draft, facts, card, cardFile: "reader.md", factsFile: "facts.md", report: { words: 12, findings: [] } as unknown as Report,
    }).problems;
    const text = (lines: string) => `Version 2.4 needs a newer Node than 16, so move first.\n\n\`\`\`sh\n${lines}\n\`\`\`\n`;
    assert.deepEqual(run(text("npm install -g tool@2.4\ntool init")), []);
    assert.deepEqual(run(text("npm install -g tool@2.4\ntool init --force")), [
      'code code block: npm install -g tool@2.4 is in the text but not on facts.md: if the draft or the request states it, add "in Q1 code code block: npm install -g tool@2.4"; otherwise take it out',
    ]);
  });

  test("prints the words of each part's answers, and of its section when the text has a heading for each part", () => {
    const card = CARD.replace(/^Q1 /m, "Part: Upgrade\nQ1 ").replace(/^Q2 /m, "Part: Install\nQ2 ").replace(/^A2 .*$/m, "A2 Install it below.");
    const text = (install: string) => `# Release\n\nVersion 2.4 needs a newer Node than 16.\n\n## Upgrade\n\nMove off Node 16 first.\n\n## Install\n\n${install}\n\n\`\`\`sh\nnpm install -g tool@2.4\n\`\`\`\n`;
    const r = folder(text("Install it with the command below, on every runner."), DECIDE, card).done();
    assert.match(r.stdout, /\n {2}parts: the words of each part's answers, and of its section in the text\n {4}Upgrade: answers 13, section 4\n {4}Install: answers 3, section 9, more than twice its answers\n/);
    assert.equal(r.code, 0);
    // Without a heading for each part, only the answers.
    const flat = folder("Version 2.4 needs a newer Node than 16. Move off Node 16 first, then install it below.\n\n```sh\nnpm install -g tool@2.4\n```\n", DECIDE, card).done();
    assert.match(flat.stdout, /\n {4}Upgrade: answers 13\n {4}Install: answers 3\n/);
    assert.doesNotMatch(folder(HONEST, DECIDE).done().stdout, /parts:/);
  });

  test("not a fact spares the note only a name that still stands in the text", () => {
    const draft = "Version 2.4 ships from Monday; Priya Shah signs it off.\n";
    const facts = "in Q1 number 2.4\nout name Monday | not a fact\nout name Priya Shah | not a fact\n";
    const run = (text: string) => gate({
      text, draft, facts: facts.replace(/^(.+)$/gm, "$1   <- the words around it"), card: CARD, cardFile: "reader.md", factsFile: "facts.md",
      report: { words: 8, findings: [] } as unknown as Report, note: { content: "Left out: nothing else.", file: "note.md" },
    }).problems;
    assert.deepEqual(run("Version 2.4 ships from Monday.\n"), ["note.md does not name name Priya Shah, which is marked out"]);
  });

  test("not a fact is accepted on name lines only", () => {
    const draft = "Version 2.4 ships from Monday with 3 fixes.\n";
    const facts = "in Q1 number 2.4\nout name Monday | not a fact\nout number 3 | not a fact\n";
    const problems = gate({
      text: "Version 2.4 ships from Monday with 3 fixes.\n", draft, facts: facts.replace(/^(.+)$/gm, "$1   <- the words around it"),
      card: CARD, cardFile: "reader.md", factsFile: "facts.md", report: { words: 8, findings: [] } as unknown as Report,
      note: { content: "Left out: nothing else.", file: "note.md" },
    }).problems;
    assert.deepEqual(problems, ["number 3 is marked out but is in the text", "note.md does not name number 3, which is marked out"]);
  });

  test("a word marked out as not a fact may stand in the text", () => {
    const draft = "Version 2.4 ships from Monday.\n";
    assert.deepEqual(bare("Version 2.4 ships from Monday.\n", draft, 'in Q1 number 2.4\nout name Monday | not a fact: only the weekday in "from Monday"\n'), []);
    assert.deepEqual(bare("Version 2.4 ships from Monday.\n", draft, "in Q1 number 2.4\nout name Monday | she does not plan by the day\n"), ["name Monday is marked out but is in the text"]);
  });

  test("a name of capitalized words is compared by its words", () => {
    const draft = "The limit was raised by Dana Whitfield on Thursday.\n";
    const facts = "in name Dana Whitfield\nin name Thursday\n";
    assert.deepEqual(bare("On Thursday Dana Whitfield raised the limit.\n", draft, facts), []);
    assert.deepEqual(bare("On Friday Dana Whitfield raised the limit.\n", draft, facts), [
      "name Thursday is marked in but is not in the text",
      "name On Friday Dana Whitfield is in the text but not on facts.md: if the draft or the request states it, add \"in Q1 name On Friday Dana Whitfield\"; otherwise take it out",
    ]);
  });

  test("prints how many listed facts the draft and the text hold", () => {
    const r = folder("Version 2.4 is out.\n\n```sh\nnpm install -g tool@2.4\n```\n", DECIDE).done();
    assert.match(r.stdout, /words: draft \d+, 5 listed facts; answers 19, Main 6; text \d+ \(\d+%\), 2 listed facts;/);
    assert.match(r.stdout, /number 16 is marked in but is not in the text/);
    const dir = tempDir();
    writeFileSync(join(dir, "reader.md"), CARD);
    writeFileSync(join(dir, "facts.md"), "in number 2.4\nin name Node\nin number 18\nout name Friday | not a fact\n");
    writeFileSync(join(dir, "text.md"), "Version 2.4 needs Node 18.\n");
    assert.match(run(["done", join(dir, "text.md"), "--lang", "en"]).stdout, /words: answers 19, Main 6; text 3, 3 listed facts;/);
  });

  test("usage", () => {
    assert.equal(run(["done"]).code, 2);
    assert.equal(run(["facts"]).code, 2);
  });
});

describe("diff", () => {
  test("prints the length line and keeps the star in inline code", () => {
    const dir = tempDir();
    const a = join(dir, "a.md"), b = join(dir, "b.md");
    writeFileSync(a, "Do not use `SELECT *` in this one long sentence here.\n");
    writeFileSync(b, "Avoid `SELECT`.\n");
    const r = run(["diff", a, b]);
    assert.match(r.stdout, /^ {2}length {3}9 -> 1 words \(11% of the original\)$/m);
    assert.match(r.stdout, /lost code {3}`SELECT \*`/);
  });
});
