# Changelog

What changed in each release, newest first.

## 1.0.0

### New

- The README is new: where writehuman comes from, what it does for a reader and how to try it. The method, the corpora and the calibration are in `docs/how-it-works.md`.
- The Agent Skill is rewritten. It has the agent write a text for one reader in eight steps: a reader card that draws the reader and lists their questions, a list of the draft's facts with a decision on each, the main point and an answer to each question, the text written from them, `writehuman done` until it exits 0, and a note that names what was left out. It opens with the rule of the person who asked: a short text that reaches the goal beats a complete one, a fact goes when it is of no or almost no use to this reader, the text gets short by spending fewer words on each fact, and interest counts, so a story can be what makes a reader go on. A long text is written part by part. The check for stock phrases is part of `done`.
- `writehuman reader [<file>]` writes the reader card (`reader.md`) and checks that it is filled in. Eight lines draw the reader: `Reader` (one person and how they come to the text), `Knows`, `Does not know` (what they lack to follow the text), `Goal`, `Aim` (what the person who asked wants the text to do with this reader: "tell them" or "tell her", and whatever more the request says, such as a length they named), `Holds` (what makes this reader go on: a story, something of theirs at stake, or "nothing more"), `No use` (what the draft holds that they did not come for) and `Use`; "nothing" is an answer for `Does not know`, `Holds` and `No use`. Then come the questions, `Main:` (the short answer to the first question, which the text opens with, in at most 30 words) and an answer to each question. Where `Main:` is the whole answer to the first question, that question needs no answer line. A text that is its story, such as an essay, opens `Holds` with "the story itself" and names its pieces; on such a card a piece of the story gets a scene line (`S3 ...`) of at most 40 words in place of the answer: what happens and what the reader gets from it, for the text to tell. Any other card takes answers only, since a story that serves a pitch or a launch post is carried by an answer. A text that six questions do not cover, such as an essay or a README of sections, puts them in parts, each opened by a `Part: <name>` line; in a text that is looked up the line may name the task of the reader who comes to it after a colon, with at most six questions in a part, numbered through. The command refuses "understand" as a goal, a question without what the answer is for ("so that ..."), more than six questions in one part, and a `Use:` line that does not begin with "read once" or "looked up".
- `writehuman facts <draft>` lists the draft's numbers, names, code spans, paths and URLs. With `--out` it writes them as a list to decide in or out, each with the words around it and grouped under the draft's headings, once the card is filled in, and it keeps the decisions already there. A clock time with its zone ("06:00 UTC"), an ISO date, a number with its unit ("250 GB"), a key combination ("Ctrl+C"), a hyphenated identifier ("INC-2291") and a relative path ("lab/README.md") are one fact each, capitalized words in a row are one name (the pronoun "I" is no part of one), and names on a "Label: value" line are listed. The words of a path or a link are not listed again as names, and abbreviations that the language pack knows as common words ("PR", "API") are left out.
- `writehuman done [<draft>] <text>` exits 0 only when:
  - the card is filled in, with a `Main:` of at most 30 words that holds no fact marked out, and an answer or a scene of at most 40 words to every question after the first; an answer holds a fact marked in for its question, unless `Main:` holds them all;
  - every fact of the draft is on the list and decided, and an out has a reason;
  - the facts marked in are in the text (a code span also in a code block), the facts marked out are not, and no other fact is (a code block made of the list's code spans is none);
  - the first paragraph, after the title and a byline, holds the facts of `Main:`;
  - the text is not the draft's own sentences handed back: less than 90% of its words stand in runs of six or more words in a row that the draft has too, however its sentences are joined or split;
  - outside code blocks and tables, the text has at most one and a half times the words of the answers, and never less room than `Main:` and the answers together; a scene may take four times the words of its line when the line names a fact that stands in the text, but a text with scenes never runs longer than its draft; a text that is looked up has 10 more words for every distinct fact that `facts` listed, that is marked in and stands in the text, and that no answer holds;
  - a text the card says is looked up has a heading, a list or a table once it runs past 120 words;
  - `note.md` names every fact marked out;
  - `check` finds no error-level finding.

  The limit is no target: a text that ends within 10 words of it gets a note, and so does a card read once in parts that is not a story itself, with the words that its questions past the sixth add to the limit. Two code blocks that open with the same line are each looked for in the text and counted on their own. It prints the words of draft, answers, `Main:` and text, how many listed facts the draft and the text hold, the facts in and out, and the shape of the text with its longest sentence. For a card in parts it prints the words of each part's answers and, when the text has a heading for each part, of its section, with a note where a section has more than twice the words of its answers. Under `openings:` it prints the headings and the first sentence of each paragraph, and under `said again?` the sentences of running text further down whose listed facts the first paragraph already holds. `--reader`, `--facts`, `--note` and `--lang` change what it reads.
- `check --pairs` reports rare word pairs with the English pack.
- `check --use looked-up` checks a text that is looked up, such as a handbook: there a heading that opens with What, Why or How is only a warning. `done` checks with the use on the card.
- New English rules for what current models write far more often than people: a denial followed by a correction ("X isn't Y. It's Z."), a correction tacked on with a comma and "not", sentences that open with "Nobody", "None of this" or "Nothing", "You don't need to ...", a count lead-in ("A few things to check"), a paragraph that ends on "That's ...", a heading that opens with What, Why or How, and a paragraph that opens with a bold label. Every rule message says what to do about it.
- A phrase without a verb that a comma or a dash sets off after a noun or a clause it specifies, in the middle of a sentence or at its end, is always an error by the owner's policy, like the em dash, and it adds nothing to the score. `move.hung-on` marks an apposition ("Joss Whitcombe, the editor, said yes") and a measure or a state ("we found a pallet of 96 jars of it, 3 days past its date"). `move.hung-on-ing` marks a participle in -ing or a past participle ("Small statistical models in the CLI, built from billions of words, mark ...", "I've spent my Saturdays at the food bank, sorting donations and packing bags"). The messages name the repair: a clause with its verb, a sentence of its own, or the description before the noun. No measurement carries the two rules, and a held-out set shows the construction in human text at least as often as in model text, so the messages give no ratio. They leave alone a participle that opens the sentence, lists (also two -ing phrases joined by "and" after one verb), a second clause with a verb of its own, a gerund as subject, a relative clause, an address or a date, direct address, what follows a colon, participles that have become prepositions ("including", "according to"), and whatever closed classes of words and the irregular verb forms cannot tell from a clause. On the training corpus they mark 13.8% of the texts people wrote.
- The JSON report gives each finding its `level`, its `family` (word, phrase, move, markup or typography) and the index of its `paragraph` and `sentence`, and lists every paragraph with its words and its error-level and warning-level findings.
- `diff` prints the length of both texts.

### Changed

- The English pack has a new format. Every word, phrase and rule carries the level that a measurement on matched pairs gave it (a human text and a model text written to the same request): `error`, `warning` or silent. A word or phrase is an error only when the pairs show it directly: at least twice as often in model text at the lower bound, in at least 30 model texts, and in most of the corpora and kinds of text where it occurs. Most former errors are warnings now, and names are no longer word entries. On the human texts of its corpus of pairs the pack puts 0.8 error-level findings on every 1000 words.
- For English the score is the number of error-level findings per 1000 words, without the three policy rules. Only a text without error-level findings is human-like, and above 3.16 a text is llm-like. The em dash is still always an error.
- Contractions are read as themselves: "don't" is no longer counted as "do" and "it's" no longer as "its", so `its a testament to` stops firing on `it's a testament to`.
- Narrower rules: a heading that is a question ("What is X?") or a task title ("How to install") is no longer marked, the heading rule is measured only on kinds of text that kept their markup, a bold term that opens a parameter list is no label, and markup inside code blocks and tables is not marked. The colon lead-in rule ("The fix was simple: ...") is a warning now; it skips one-word labels and title-case field labels.
- Bold paragraph labels that end in a colon (`**Note:**`, `**Note**:`) are flagged like labels that end in a full stop.
- A full stop inside inline code no longer ends a sentence.
- The lab and the CLI detect the language of short texts the same way.
- `diff` keeps the star in inline code such as `` `SELECT *` ``, shows facts as written, and no longer reports a name as lost when it only moved to the start of a sentence.
- The English pack file is 8.3 MB instead of 62 MB.
- `lab/` builds the new format: `remeasure/` gives words and phrases their levels, `pack_levels.py` writes the pack, `rules_on_pairs.py` measures the rules, `calibrate.py` sets the verdict, and `pairs/` holds the tools that build a corpus of matched pairs.

### Removed

- English reports no longer show sentence constructions (`tpl`) or document style lines (`doc`), and the English pack no longer ships `en.doc.json`: on matched pairs they added nothing. Rare word pairs (`pair.rare`) appear only with `--pairs`. The Russian report is as before.
- The English verdict cut-offs 101.7 and 133.2 and the benchmark tables of the old English pack are gone from the docs. They belonged to the scoring of 0.1.1.

## 0.1.1

- The repository is now `arslanrakh/write-human`; the package metadata links there. The npm package and the command keep the name `writehuman`: npm refuses `write-human` as too close to an existing name.
- AGENTS.md for coding agents working on this repository; CLAUDE.md imports it.
- The CLI is on npm, and the docs, the Agent Skill and the missing-pack hint install it from there. The GitHub release still carries `writehuman.tgz`.
- Before each run the Agent Skill compares the installed CLI with the newest version on npm and updates it when it can. A CLI it cannot write to, such as one pinned in a container image, stays as it is.

## 0.1.0

First public release.

- `writehuman check` reads text or Markdown, from files or from stdin with `-`. It flags what LLMs write far more often than people did and gives the ratio for every hit. Output is plain text, JSON or a single HTML page (`--format`, `--out` and `--title`).
- It looks at words and phrases of up to four lemmas, sentence constructions, markup, typography, rare word pairs and document style.
- A document gets a score per 100 words and one of three verdicts, `human-like`, `borderline` or `llm-like`. Human texts from the benchmark set the cut-offs. Rare word pairs and em dashes are not scored.
- An em dash (U+2014) is always reported as an error.
- `writehuman diff` shows numbers, code, paths, URLs, hashes and names that went missing or appeared in a rewrite.
- Exit code 0 means no errors were found and 1 means some were. A usage or setup problem exits with 2.
- The English pack is built from public data only. People wrote about 2.8 billion of its tokens before 2022-11-30, in eight registers of equal weight, and 11 model families wrote 42 million. Packs for some other European languages are included.
- On 15 held-out English sets the mean AUROC is 0.96. When 5% of human texts are flagged, 90% of LLM texts are caught.
- The Agent Skill runs a loop of checking and rewriting. `npx skills add arslanr-com/writehuman` installs it.
- The CLI ships as one file that runs on Node.js 18 or later. It installs from the GitHub release.
- `lab/` holds the Python code that fetches public data, builds packs and measures accuracy.
