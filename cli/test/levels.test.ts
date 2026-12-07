// Packs in the levels format (format 2): every word, phrase and rule carries the level that matched pairs gave it.
// The fixture is cli/test/fixtures/packs2: en.json in format 2 with its calibration and pair list, ru.json in format 1.
import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, test } from "node:test";
import { blocks, closingNoNew, hungSpans, sentences, type HungKind } from "../src/structure.ts";
import { FIXTURES, run, type FindingJson, type ReportJson } from "./helpers.ts";

const PACKS2 = join(FIXTURES, "packs2");
const EM_DASH = "\u2014";
const EN_DASH = "\u2013";

function check(text: string, ...args: string[]): { code: number | null; report: ReportJson; stdout: string } {
  const r = run(["check", "-", "--lang", "en", "--format", "json", ...args], { input: text, packs: PACKS2 });
  if (r.code === 2) throw new Error(r.stderr);
  const reports = JSON.parse(r.stdout) as ReportJson[];
  assert.equal(reports.length, 1);
  return { code: r.code, report: reports[0]!, stdout: r.stdout };
}

const only = (report: ReportJson, rule: string): FindingJson[] => report.findings.filter((f) => f.rule === rule);

describe("words and phrases", () => {
  test("a unit fires at its level, with the ratio the pack shows", () => {
    const { code, report } = check("We delved into the logs. The tapestry hung there.\n");
    const [delve, tapestry] = only(report, "lex.word");
    assert.deepEqual([delve?.text, delve?.severity, delve?.level, delve?.family], ["delved", "error", "error", "word"]);
    assert.equal(delve?.message, '"delve": 5.5x more frequent in LLM text than in human text before 2022');
    assert.deepEqual(delve?.evidence, { unit: "delve", x: 5.5 });
    assert.deepEqual([tapestry?.text, tapestry?.severity], ["tapestry", "warning"]);
    assert.equal(code, 1);
  });

  test("a silent unit reports nothing but still keeps the shorter units inside it from firing", () => {
    const { code, report } = check("The results paint a rich tapestry. They underscore it.\n");
    assert.deepEqual(report.findings, []);
    assert.equal(code, 0);
  });

  test("a phrase is a phrase, and a unit common in human text fires only where the text overuses it", () => {
    const { report } = check("A seamless experience. This step is crucial.\n");
    assert.deepEqual(report.findings.map((f) => [f.text, f.family]), [["seamless experience", "phrase"]]);
    const { report: twice } = check("This step is crucial. The next one is crucial too.\n");
    const flagged = only(twice, "lex.word");
    assert.equal(flagged.length, 2);
    assert.equal(flagged[0]!.severity, "error");
    assert.match(flagged[0]!.message, /^"crucial": 2 times here, human norm for this length is 0\.0 \(LLM: 3\.1x\)$/);
  });

  test("no sentence skeletons and no document style lines", () => {
    const sentence = "First, the cache, the index, the queue, and the log were cold, slow, and noisy, so we waited.";
    const { report } = check(Array(12).fill(sentence).join(" ") + "\nIt is worth noting that the cache was cold.\n");
    assert.equal(only(report, "tpl").length, 0);
    assert.deepEqual(report.docFindings, []);
    assert.equal(report.docScore, 0);
  });
});

describe("rules", () => {
  test("a rule fires at the level the pack gives it, with the paired ratio and its lower bound", () => {
    const { code, report } = check("- **Speed:** builds finish in 40 seconds.\n- **Size:** small.\n");
    const labels = only(report, "md.bold-label");
    assert.equal(labels.length, 2);
    assert.equal(labels[0]!.severity, "error");
    assert.equal(labels[0]!.family, "markup");
    assert.deepEqual(labels[0]!.parts, [[2, 4], [10, 12]]);
    assert.equal(labels[0]!.message, "List item with a bold label: drop the bold, or turn the list into sentences. 290x more frequent in LLM text than in human text on matched pairs.");
    assert.deepEqual(labels[0]!.evidence, { x: 290, lb: 210 });
    assert.equal(only(report, "md.bold")[0]?.severity, "warning");
    // a silent rule (md.bullet) gives no finding but keeps its deviation entry
    assert.equal(only(report, "md.bullet").length, 0);
    assert.ok(report.deviations.some((d) => d.rule === "md.bullet"));
    assert.equal(code, 1);
  });

  test("a rule the pack has not measured is silent", () => {
    // move.thats-end is in lab/patterns.json but not in the fixture pack
    const { report } = check("It was late. That's the whole story.\n");
    assert.equal(only(report, "move.thats-end").length, 0);
  });

  test("the moves of current models", () => {
    const text = [
      "# Release notes",
      "",
      "The fix isn't a new tool. It's a habit. Nobody reads the logs, not even ops. Plans change, not people.",
      "",
      "## Why it matters",
      "",
      "A few things to check before you ship. You don't need a framework for that.",
      "",
    ].join("\n");
    const { report } = check(text);
    const got = report.findings.filter((f) => f.family === "move").map((f) => [f.rule, f.text, f.severity]);
    assert.deepEqual(got, [
      ["move.isnt-its-across", "The fix isn't a new tool. It's a", "error"],
      ["move.nobody", "Nobody", "error"],
      ["move.not-y", ", not people", "error"],
      ["move.wh-heading", "## Why it matters", "error"],
      ["move.count-lead-in", "A few things", "error"],
      ["move.dont-need", "You don't need", "warning"],
    ]);
  });

  test("the closing rule marks a last paragraph that adds no number, name or code", () => {
    const text = "Paris has 2 million people. It is old.\n\nThe Seine runs through it in 13 bridges.\n\nCities like Paris are worth a visit.\n";
    const { report } = check(text);
    const [c] = only(report, "move.closing-no-new");
    assert.ok(c);
    assert.equal(c.text, "Cities like Paris are worth a visit.");
    assert.equal(c.paragraph, 2);
    const fresh = check(text.replace("worth a visit", "worth 3 visits"));
    assert.equal(only(fresh.report, "move.closing-no-new").length, 0);
  });
});

describe("what the rules leave alone", () => {
  test("a heading phrased as a question or a task title is not the move; a clause heading is", () => {
    const text = "# Tool\n\nIntro.\n\n## How to install\n\nRun it.\n\n## What is a ring buffer?\n\nA queue.\n\n## What I learned\n\nPatience.\n\nwhy this works\n\nEnd.\n";
    assert.deepEqual(only(check(text).report, "move.wh-heading").map((f) => f.text), ["## What I learned"]);
  });

  test("the heading rule goes by the use: an error in a text read once, a warning in one that is looked up", () => {
    const text = "# Handbook\n\nIntro.\n\n## What to check\n\nThe logs.\n\n## Next\n\nEnd.\n";
    const sev = (...args: string[]) => only(check(text, ...args).report, "move.wh-heading").map((f) => f.severity);
    assert.deepEqual(sev(), ["error"]);
    assert.deepEqual(sev("--use", "read-once"), ["error"]);
    assert.deepEqual(sev("--use", "looked-up"), ["warning"]);
    assert.equal(check(text, "--use", "looked-up").code, 0);
    // Other rules keep their level whatever the use.
    assert.deepEqual(only(check("We delved into it.\n", "--use", "looked-up").report, "lex.word").map((f) => f.severity), ["error"]);
    const r = run(["check", "-", "--lang", "en", "--use", "handbook"], { input: text, packs: PACKS2 });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /--use must be one of read-once, looked-up/);
  });

  test("a bold term that opens a parameter list is not a label; a label closed by a period or colon is", () => {
    const text = "- **`timeout`** - seconds to wait\n- **:id** is the topic id\n- **Speed.** Builds are fast.\n- **Size**: small\n";
    assert.deepEqual(only(check(text).report, "md.bold-label").map((f) => f.line), [3, 4]);
    const para = "**Note:** run it twice.\n\n**Step 4.** Click run.\n\n**Keep it short.** Nobody reads long notes.\n\n"
      + "**Important**: back up first.\n\n**4:** no label without a word.\n\n**Heading only:**\n\nText.\n";
    const paraLabels = only(check(para).report, "md.bold-para-label");
    assert.deepEqual(paraLabels.map((f) => f.line), [1, 3, 5, 7]);
    // the colon is marked with the bold markers whether it is inside them or after them
    assert.deepEqual(paraLabels.map((f) => f.parts?.length), [2, 2, 2, 3]);
  });

  test("a contraction is read as itself, not as the word the lemmatizer folds it into", () => {
    // the fixture pack maps "don't" to "do" and "it's" to "its", as the candidates' form table does
    const units = (t: string) => only(check(t).report, "lex.phrase").map((f) => f.evidence.unit);
    assert.deepEqual(units("You do need a plan.\n"), ["you do need"]);
    assert.deepEqual(units("You don't need a plan.\n"), []);
    assert.deepEqual(units("The trust its earned slowly.\n"), ["its earn"]);
    assert.deepEqual(units("The trust it's earned slowly.\n"), []);
  });

  test("markup rules do not look inside code blocks and tables", () => {
    const text = "Intro text here.\n\n    - **Speed:** in an indented code block\n\n| **Speed:** | fast |\n|---|---|\n\n- **Speed:** a real label\n";
    const labels = only(check(text).report, "md.bold-label");
    assert.deepEqual(labels.map((f) => f.line), [8]);
    assert.ok(only(check(text).report, "md.bold").every((f) => f.line === 8));
  });

  test("plain statements and replies are not the moves", () => {
    const { report } = check("Neither works on Windows. No, not at all. Rest well, not to sleep but to think. Plans change, not people.\n");
    assert.equal(only(report, "move.nobody").length, 0);
    assert.deepEqual(only(report, "move.not-y").map((f) => f.text), [", not people"]);
  });

  test("a colon lead-in needs two words and is not a title-case field label", () => {
    const { report } = check("Note: it works.\nDesign Firm: Acme Studio\nThe result was plain: a faster build.\n");
    assert.deepEqual(only(report, "move.colon-lead").map((f) => f.text), ["The result was plain: "]);
  });
});

describe("a description hung on after a comma", () => {
  const MEANT: [string, string][] = [
    ["In the week a mother was told we had no baby food, we found a pallet of 96 jars of it, 3 days past its date.", "3 days past its date"],
    ["I close the tab after two sentences, the rage quit of a reader who sees a text written for no one.", "the rage quit of a reader who sees a text written for no one"],
    ["Something plays a role, a simple answer comes as three headings and nine bullets, and I close the tab after two sentences, the rage quit of a reader.", "the rage quit of a reader"],
    ["One of its 4 disks had been dead since 2021, its light amber for three years while we made coffee next to it.", "its light amber for three years while we made coffee next to it"],
    ["**Check the law first.** The guide introduces the Product Goal, a long-term objective the team works toward.", "a long-term objective the team works toward"],
  ];
  // The owner's sentence in every opening of its fronted part, and without one.
  const FOUND = "we found a pallet of 96 jars of it";
  const OPENINGS = ["In the week a mother was told we had no baby food, ", "The week a mother was told we had no baby food, ",
    "That week a mother was told we had no baby food, ", "When a mother was told we had no baby food, ", ""];
  // The tails a run wrote, and the same tail after another separator, as a word, with a quantifier, as a fragment.
  const WIDER: [string, string][] = [
    ["The archive keeps growing every month, about 40 a month.", "about 40 a month"],
    ["We keep a copy of the data, every file with a checksum.", "every file with a checksum"],
    ["The handbook covers what matters, exactly the parts people ask for.", "exactly the parts people ask for"],
    ["We sent the draft to forty people, some of them readers who had seen it.", "some of them readers who had seen it"],
    ["The paper printed little news that year, mostly sports results and small ads.", "mostly sports results and small ads"],
    ["The whole guide is one page, [the skill file](skills/x.md).", "[the skill file](skills/x.md)"],
    ["We found a pallet of 96 jars of it - 3 days past its date.", "3 days past its date"],
    [`We found a pallet of 96 jars of it ${EN_DASH} 3 days past its date.`, "3 days past its date"],
    [`We found a pallet of 96 jars of it${EM_DASH}3 days past its date.`, "3 days past its date"],
    ["We found a pallet of 96 jars of it; 3 days past its date.", "3 days past its date"],
    ["We found a pallet of 96 jars of it. 3 days past its date.", "3 days past its date"],
    ["We found a pallet of 96 jars of it. Three days past its date.", "Three days past its date"],
    ["We found a pallet of 96 jars of it, three days past its date.", "three days past its date"],
    ["We found a pallet of 96 jars of it, all 3 days past their date.", "all 3 days past their date"],
    ["We found a pallet of 96 jars of it, each 3 days past its date.", "each 3 days past its date"],
  ];
  const NOT_MEANT = [
    "If the copy fails, the job stops.", // a clause with its own verb after a fronted part
    "If the copy fails, the job stops at the first error.",
    "When I came home, the job stops at the first error.",
    "Every time the scanner learns a trick, a variant appears with another.",
    "I just knew that after twenty minutes on the bank, my chest felt looser.",
    "We bought apples, pears, the big melons.", // the last item of a list
    "We bought apples, a melon and 3 pears.",
    "It reads the web corpus, a sample when there is one and a few edge cases.",
    "We need three things: flour, sugar, a ripe banana.",
    "There was a sofa, matching tables and a stereo, the cabinet with flowers.",
    "We keep the backup on a disk, on a disk at the town library.", // a preposition or a conjunction opens it
    "We bought apples and pears, and 3 melons.",
    "She lives in a small house in Leeds, England.", // an address or a date
    "The shop opened on a Monday in June, 2021.",
    "Now later the value doubles, 67 becomes 134 - an error of 1.", // a verb after a number
    "We drove for hours past the farms, the Guardian reported.", // a verb at the end
    "The more intense the pain, the closer the friend.",
    "Thanks for all the help, a little.", // too short to tell
    "Did we find a pallet of 96 jars, 3 days past its date?", // a question
    "We found a pallet of 96 jars of it (3 days past its date).", // brackets and a colon are left alone
    "We found a pallet of 96 jars of it: 3 days past its date.",
    "The account opened on January 28, 2017 caught the eye of the bank.", // a date with its year before the verb
    "The higher the price, the greater the risk.", // a comparison
    "Whatever the reason, the job stops at the first error.", // fronted openers
    "Using the proxy pattern, a class controls access to another object.",
    "We waited for an hour, the bus never came.", // a comma splice with its own verb
    "We tried for an hour, the towel catches the first spray.",
    "The text gets short by spending fewer words on each fact; the facts stay.",
    "The team asked us for the files, the owner thanked them all.",
    "We tried three new tools, all of which failed.", // a relative clause
    "I talked to five people who take classes, two of whom had been there.",
    "It is the right thing to do when it hurts, the same as you would for a friend.", // a comparison
    "She shared what she knows with me on the trip, one sip at a time.", // a manner or a time
    "We had plans and I cancelled them, three times in a row.",
    "The students then bring it back to the office, all in a very organized fashion.",
    "Just check the job boards, just check out the specifications on any of them.", // "just" before a verb
    "There were a lot of awesome prompts - my thanks to everyone who came!", // an exclamation
    "We waited by the door. Three people came to the party.", // a sentence after a full stop
    "We waited by the door. Two weeks later we left.",
    "Hermite turned away from it; Godel showed that truth outruns proof; the paradox of the sphere.", // a list
  ];

  // The four kinds the owner named, in the middle of a sentence and at its end, and the sentences of the run that
  // the rule as built for brief 41 did not see.
  const KINDS: [string, [HungKind, string][]][] = [
    ["writehuman, a free CLI with an agent skill, shows what reads as machine-written.", [["apposition", "a free CLI with an agent skill"]]],
    ["Joss Whitcombe, the editor, said yes within a day.", [["apposition", "the editor"]]],
    [`His outfit${EM_DASH}a periwinkle gown${EM_DASH}stirred a row.`, [["apposition", "a periwinkle gown"]]],
    ["Today I'm releasing Larder 1.0, a small open-source app that shows a food bank every morning which food goes out of date first.",
      [["apposition", "a small open-source app that shows a food bank every morning which food goes out of date first"]]],
    ["I'm Ilse Brandt, one of 2 developers at the Gazette, the daily paper of a town of 60,000 people.",
      [["measure", "one of 2 developers at the Gazette"], ["apposition", "the daily paper of a town of 60,000 people"]]],
    ["They were names and figures in court reports, exactly the parts people ask us for.", [["apposition", "exactly the parts people ask us for"]]],
    ["There are no accounts, just a PIN of 4 digits per shift.", [["apposition", "just a PIN of 4 digits per shift"]]],
    ["I can't read the actual study, only the abstract.", [["apposition", "only the abstract"]]],
    ["It was the cupboard again, only newer: we had assumed a backup worked.", [["measure", "only newer"]]],
    ["In March 2025 that cost us 140 kg, mostly tins pushed to the back.", [["measure", "mostly tins pushed to the back"]]],
    ["4,500 are still missing, mostly sports results and small ads, and somebody's first job was in one of those small ads.",
      [["measure", "mostly sports results and small ads"]]],
    ["Small statistical models in the CLI, built from billions of words, mark what LLMs write far more often.",
      [["past", "built from billions of words"]]],
    ["The material is cut by a plotter, supplied to us as a vector file.", [["past", "supplied to us as a vector file"]]],
    ["1.3 TB is used, growing by about 60 GB a month.", [["ing", "growing by about 60 GB a month"]]],
    ["I've spent my Saturdays at the food bank, sorting donations and packing bags.", [["ing", "sorting donations and packing bags"]]],
    ["The government, showing its usual skill, has banned bicycles.", [["ing", "showing its usual skill"]]],
    // The examiner's misses: a clause without "that" inside the participle, a fronted part before the clause, and a
    // description before ", and" with a clause of its own.
    ["Small statistical models in the CLI, built from billions of words people wrote before ChatGPT and from the text of many LLMs, mark each word.",
      [["past", "built from billions of words people wrote before ChatGPT and from the text of many LLMs"]]],
    ["Since 2019 I've spent my Saturdays at the Riverside Food Bank, sorting donations and packing bags.", [["ing", "sorting donations and packing bags"]]],
    ["Since 2019, I've spent my Saturdays at the Riverside Food Bank, sorting donations and packing bags.", [["ing", "sorting donations and packing bags"]]],
    ["For years I've been spending my Saturdays at the food bank, sorting donations and packing bags.", [["ing", "sorting donations and packing bags"]]],
    ["The fix was a DNS record, an entry that tells computers where to find each other, and every computer uses it.",
      [["apposition", "an entry that tells computers where to find each other"]]],
    ["The paper kept those years on microfilm, 104 reels for those two years, and nobody had scanned them.", [["measure", "104 reels for those two years"]]],
    ["We could train 10 models, each using images of a single digit.", [["measure", "each using images of a single digit"]]],
  ];
  // The plain sentences the examiner found, as kinds: lists, comma splices, a gerund as subject, a fronted part, a
  // choice between two -ing phrases.
  const PLAIN = [
    "We start on January 1, the beginning of the tax year, or any other date you choose.",
    "Most of the work is finding an idea, drafting it and editing it.",
    "In this draft I'm stifling characters, burying details and barricading scenes.",
    "The rest of the time goes on deciding to restore, picking the moment and pointing the applications at the restored database.",
    "My children and their friends, all come out to play.",
    "The tournament returns and every ship, every mod, will have to be built.",
    "I had a degree, a to-do app, and a half-finished blog built in Laravel.",
    "The tool is small, designed to snoop, listen and emulate tags.",
    "The ones with a coach doubled their savings, the ones without stayed at less than half of the target.",
    "We built two classes, each class stands for one table.",
    "There is no single recipe for it, seeing what works is part of the fun.",
    "Using the proxy pattern, a class stands for another object.",
    "I never know which is better, saving time or saving space.",
  ];
  // Left alone: a participle that opens the sentence, lists, a relative clause, an address or a date, direct
  // address, what follows a colon, a clause with an irregular verb, gerunds, two adjectives.
  const LEFT_ALONE = [
    "Built from billions of words, the models mark what LLMs write.",
    "Sorting donations every Saturday, I met half the town.",
    "We bought apples, a melon from the market, and 3 pears.",
    "It is the woman next door, the girl in the classroom, the stranger on the bus.",
    "The calcium in your bones, the iron in your blood: all of it was forged in a star.",
    "The trio were developed at a slow pace, graduated to the NHL, and have since been rewarded.",
    "You can start with learning new languages, learning to cook new recipes, learning to stitch.",
    "Switch to water, sparkling water, unsweetened tea or coffee.",
    "The tool, which was built from billions of words, marks phrases.",
    "She lives at 10 Downing Street, London.",
    "We met on Monday, 5 May 2025.",
    "Thank you for coming, my friend.",
    "Listen, my friend, it is late.",
    "The rule is simple: a small tool, built from words, marks phrases.",
    "I left at noon, the dog ran away.",
    "We waited for an hour, the kids went home.",
    "I like many things in life, cooking is my passion.",
    "During the test, cooling them with spray would make the board work.",
    "Therefore, allowing a smooth start will help your child.",
    "Ballot measures bundle changes under a single, appealing title.",
    "I also learned that I can haggle well, the ethics of which I now struggle with.",
    'The rule marks an apposition ("Joss Whitcombe, the editor, said yes") as an error.', // a quoted example
  ];
  // Participles that have become prepositions: no rule marks them; hungSpans counts them when asked.
  const PREP_LIKE: [string, string][] = [
    ["We checked every day, including Sundays and holidays.", "including Sundays and holidays"],
    ["The results vary a lot, according to the paper.", "according to the paper"],
    ["The price changes with the season, depending on the shop.", "depending on the shop"],
    ["We decided to wait, given the cost of a new disk.", "given the cost of a new disk"],
  ];
  const spans = (text: string, prep = false) => hungSpans(text, prep).map(([a, b, k]) => [k, text.slice(a, b)]);
  const RULE_OF: Record<HungKind, string> = { apposition: "move.hung-on", measure: "move.hung-on", ing: "move.hung-on-ing", past: "move.hung-on-ing", prep: "" };

  test("the owner's cases are errors by his policy, left out of the score", () => {
    for (const [sentence, tail] of MEANT) {
      const { code, report } = check(sentence + "\n");
      const hits = only(report, "move.hung-on");
      assert.deepEqual(hits.map((f) => f.text), [tail], sentence);
      assert.equal(hits[0]!.severity, "error");
      assert.deepEqual(hits[0]!.evidence, { policy: "always" });
      assert.match(hits[0]!.message, /^A description without a verb set off by a comma or a dash.*give it a verb.*before the noun\. This is the owner's rule, not a measured level\.$/);
      assert.doesNotMatch(hits[0]!.message, /[0-9]x |more frequent/);
      // The bold lead-in of the last case is an error of its own (md.bold-para-label), which the score counts.
      const scored = report.findings.filter((f) => f.severity === "error" && !f.rule.startsWith("move.hung-on")).length;
      assert.equal(report.score, Math.round((10000 * scored) / report.words) / 10, sentence);
      assert.equal(code, 1);
    }
  });

  test("the four kinds, in the middle and at the end: each an error of its rule, left out of the score", () => {
    for (const [sentence, want] of KINDS) {
      assert.deepEqual(spans(sentence), want, sentence);
      const { code, report } = check(sentence + "\n");
      const hits = report.findings.filter((f) => f.rule.startsWith("move.hung-on"));
      assert.deepEqual(hits.map((f) => [f.rule, f.text]), want.map(([k, t]) => [RULE_OF[k], t]), sentence);
      for (const f of hits) {
        assert.equal(f.severity, "error");
        assert.deepEqual(f.evidence, { policy: "always" });
        assert.match(f.message, f.rule === "move.hung-on"
          ? /^A description without a verb.*give it a verb.*the owner's rule, not a measured level\.$/
          : /^A participle phrase set off by a comma or a dash.*give it a subject and a verb.*the owner's rule, not a measured level\.$/);
      }
      // The em dash is a policy rule too.
      const scored = report.findings.filter((f) => f.severity === "error" && !f.rule.startsWith("move.hung-on") && f.rule !== "dash.em").length;
      assert.equal(report.score, Math.round((10000 * scored) / report.words) / 10, sentence);
      assert.equal(code, 1);
    }
  });

  test("the sentence of the run is silent as long as the description has a verb or stands before the noun", () => {
    for (const repaired of [
      "Today I'm releasing Larder 1.0. It is a small open-source app that shows a food bank which food goes out of date first.",
      "Joss Whitcombe, who edits the paper, said yes within a day.",
      "The editor Joss Whitcombe said yes within a day.",
      "Small statistical models in the CLI, which were built from billions of words, mark what LLMs write.",
      "I've spent my Saturdays at the food bank, where I sort donations and pack bags.",
      "We found a pallet of 96 jars of it that was 3 days past its date.",
      "In the week a mother was told we had no baby food, we found, 3 days past its date, a pallet of 96 jars of it.",
    ]) assert.deepEqual(spans(repaired), [], repaired);
  });

  test("the owner's sentence is an error in every opening of its fronted part and without one", () => {
    for (const opening of OPENINGS) {
      const sentence = opening + (opening ? FOUND : "We" + FOUND.slice(2)) + ", 3 days past its date.";
      assert.deepEqual(spans(sentence), [["measure", "3 days past its date"]], sentence);
    }
  });

  test("numbers as words, quantifiers, words of degree, links, other separators and a fragment after the full stop", () => {
    for (const [text, tail] of WIDER) assert.deepEqual(spans(text).map(([, t]) => t), [tail], text);
  });

  test("what is not meant gives no finding of either rule", () => {
    for (const sentence of [...NOT_MEANT, ...LEFT_ALONE]) assert.deepEqual(spans(sentence), [], sentence);
  });

  test("the plain sentences the examiner found are silent as kinds", () => {
    for (const sentence of PLAIN) assert.deepEqual(spans(sentence), [], sentence);
  });

  test("participles that have become prepositions are left alone, and counted when asked", () => {
    for (const [sentence, tail] of PREP_LIKE) {
      assert.deepEqual(spans(sentence), [], sentence);
      assert.deepEqual(spans(sentence, true), [["prep", tail]], sentence);
      assert.equal(check(sentence + "\n").report.findings.filter((f) => f.rule.startsWith("move.hung-on")).length, 0);
    }
  });

  test("code is not prose, and the span ends before the full stop", () => {
    const text = "Run the job and see the log, `the output of a run that failed`.\n\nWe found a pallet of jars in the hall,\n3 days past its date.";
    assert.deepEqual(spans(text), [["measure", "3 days past its date"]]);
  });
});

describe("score, verdict and exit code", () => {
  test("the score is error-level findings per 1000 words, the em dash left out; warnings alone exit with 0", () => {
    const { code, report } = check(`The tapestry hung there for a while ${EM_DASH} long enough. We delved into the logs.\n`);
    assert.equal(report.words, 14);
    assert.equal(report.counts.error, 2); // the em dash and "delved"
    assert.equal(report.score, Math.round((1000 / 14) * 10) / 10);
    assert.equal(report.verdict, "llm-like");
    assert.equal(code, 1);
    const warn = check("The tapestry hung there for a long while.\n");
    assert.equal(warn.code, 0);
    assert.equal(warn.report.score, 0);
    assert.equal(warn.report.verdict, "human-like");
    assert.equal(warn.report.counts.warning, 1);
  });

  test("the text report keeps its first line", () => {
    const r = run(["check", "-", "--lang", "en"], { input: "We delved into the logs.\n", packs: PACKS2 });
    assert.equal(r.code, 1);
    const [head, line] = r.stdout.split("\n");
    assert.equal(head, "<stdin>  [en, 5 words]  score 200 (human p90 6): llm-like  |  error 1, warning 0, info 0");
    assert.match(line!, /^ {2}1:4 {2}error {3}lex\.word +"delved"/);
  });
});

describe("rare word pairs", () => {
  test("off for a format 2 pack unless --pairs asks for them", () => {
    const text = "We quietly execute the plan.\n";
    assert.equal(only(check(text).report, "pair.rare").length, 0);
    const [p] = only(check(text, "--pairs").report, "pair.rare");
    assert.equal(p?.text, "quietly execute");
    assert.equal(p?.family, "phrase");
    const r = run(["check", "-", "--lang", "en", "--pairs=yes"], { input: text, packs: PACKS2 });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /option --pairs takes no value/);
  });
});

describe("paragraphs and sentences", () => {
  test("every finding names its paragraph and sentence, and every paragraph has its counts", () => {
    const text = "# Title\n\nFirst sentence here. We delved into it.\n\n- **Size:** small and **bold** too.\n\nThe tapestry.\n";
    const { report } = check(text);
    assert.deepEqual(report.paragraphs, [
      { index: 0, kind: "heading", line: 1, words: 1, error: 0, warning: 0 },
      { index: 1, kind: "para", line: 3, words: 7, error: 1, warning: 0 },
      { index: 2, kind: "item", line: 5, words: 5, error: 1, warning: 2 },
      { index: 3, kind: "para", line: 7, words: 2, error: 0, warning: 1 },
    ]);
    const delve = only(report, "lex.word").find((f) => f.text === "delved")!;
    assert.deepEqual([delve.paragraph, delve.sentence], [1, 1]);
    for (const f of report.findings) {
      for (const k of ["level", "family", "paragraph", "sentence"]) assert.ok(k in f, k);
      assert.equal(f.level, f.severity);
    }
  });

  test("blocks and sentences", () => {
    const text = "Intro here, e.g. this one. Mr. Smith agreed! Next one\ncontinues.\n\n- item one. two\n\n```\ncode. More\n```\nWhy now\n\nText.";
    assert.deepEqual(blocks(text).map((b) => [b.kind, text.slice(b.start, b.end)]), [
      ["para", "Intro here, e.g. this one. Mr. Smith agreed! Next one\ncontinues."],
      ["item", "- item one. two"],
      ["code", "```\ncode. More\n```"],
      ["heading", "Why now"],
      ["para", "Text."],
    ]);
    const [para] = blocks(text);
    assert.deepEqual(sentences(text, para!).map(([a, b]) => text.slice(a, b)), [
      "Intro here, e.g. this one.", "Mr. Smith agreed!", "Next one\ncontinues.",
    ]);
    // a full stop inside inline code ends no sentence
    const code = "Run `cd .. && make` in the root. Print `log('Done. Bye')` once. Open `a.yaml`.";
    assert.deepEqual(sentences(code, blocks(code)[0]!).map(([a, b]) => code.slice(a, b)), [
      "Run `cd .. && make` in the root.", "Print `log('Done. Bye')` once.", "Open `a.yaml`.",
    ]);
    assert.deepEqual(closingNoNew("One. Two.\n\nThree 3.\n\nFour."), [[21, 26]]);
    assert.deepEqual(closingNoNew("One. Two.\n\nThree.\n\nFour `x`."), []);
    assert.deepEqual(closingNoNew("One.\n\nTwo."), []);
  });
});
