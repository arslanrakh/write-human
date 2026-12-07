# How writehuman works

This page covers the method behind writehuman in enough detail to check it, rebuild it or disagree with it. For installation and day-to-day commands, see the [README](../README.md).

## The question

writehuman answers one question about a text. Which parts of it differ from the way people wrote before LLMs, and differ toward the way LLMs write? Both conditions have to hold. A word that people seldom used gets no finding unless LLMs also use it a lot, and the reverse is true as well.

Every check therefore compares measured rates. One side is human writing published before ChatGPT came out on 2022-11-30. The other is LLM output. The comparison happens once, offline, when a language pack is built. At check time the CLI only looks things up in the pack. There are no model calls, no API keys and no network access, nothing is sent anywhere, and the same input always gives the same report.

```
lab/ (Python, offline)  ->  packs/<lang>.json  ->  CLI (Node.js)  ->  Agent Skill (reader card, facts, answers, done)
```

Packs exist for English and Russian, in two formats. The Russian pack is in format 1: every entry carries a ratio measured on large unmatched piles of human and LLM text. The English pack is in format 2, which we call the levels format. It starts from a format 1 pack as its list of candidates, and every word, phrase and rule in it carries a level, `error`, `warning` or silent, that a measurement on matched pairs gave it. All numbers below refer to English.

## Human text before 2022-11-30

<!-- corpus -->
The candidates of the English pack were counted on about 2.8 billion tokens of human text. News, Wikipedia and web sentences come from the Leipzig Corpora Collection. Web pages come from the 2021 FineWeb crawl, and only pages dated before 2022-11-30 are kept. Stack Overflow posts written before that date serve as typed text. The Pile (2020) adds 15 subsets, among them web text, science papers, court opinions, patents, Stack Exchange, Wikipedia, books, forums and email, with at most 150 million words taken from each. For single words, the wordfreq frequency lists (frozen in 2021) are used too.

Every text goes into one of eight registers: news, encyclopedic, web, technical, conversation, business and legal, science and fiction. Leipzig files and Pile subsets map to a register directly. FineWeb pages are sorted by site. A page from reuters.com is news, law.cornell.edu is business and legal, and reddit.com is conversation. Sites that are not on any list stay in the web register. These are the sizes of the registers:

| Register | Tokens | Sources |
|---|---|---|
| web | 1.61 B | FineWeb pages from sites on no list, Leipzig web sentences, Pile-CC, OpenWebText2 |
| science | 420 M | The Pile: ArXiv, PubMed Central, PubMed Abstracts, PhilPapers, NIH ExPorter |
| business and legal | 258 M | The Pile: FreeLaw, USPTO Backgrounds; finance and law sites |
| technical | 240 M | Stack Overflow, The Pile: Stack Exchange |
| encyclopedic | 141 M | Wikipedia, from Leipzig and from The Pile |
| fiction | 60 M | The Pile: Project Gutenberg (PG-19) |
| conversation | 41 M | The Pile: HackerNews, Ubuntu IRC, Enron Emails; forum sites |
| news | 22 M | Leipzig news sentences, news sites |

Web pages make up more than half of the English human text. With everything pooled, the norm would be the norm of the web. Words from code, law or medicine would look rare next to it, and a technical answer would get flagged for its terminology. To prevent that, the human rate of a unit is the plain average of its rates over the registers. Each register with at least 5 million tokens gets the same weight:

```
rate_H(u) = mean over registers r of (count_r(u) + 0.5) / tokens_r
```

A word that is common in any single register keeps a fair human rate this way. For single words the rate goes up to the wordfreq frequency when that is higher. The goal is a generous human norm, and in doubtful cases the human side wins.

## LLM text, one model family at a time

LLM text comes from public corpora only: LLMTrace, HAP-E (the Human-AI Parallel English corpus), SAGE and WildChat-4.8M. In English this adds up to about 42 million tokens from 11 model families. They are OpenAI (GPT-4o, GPT-4o mini, GPT-4.1, GPT-4.1 mini, o1, o3), Anthropic (Claude 3.7 Sonnet), Google (Gemini 2.0 Flash, Gemini 2.5 Flash), Meta (Llama 3, Llama 3.3), Qwen, Mistral, DeepSeek, GLM, Databricks (DBRX), Cohere (Command R) and Falcon.

Each row belongs to a topic group. In LLMTrace that is the topic. In HAP-E it is the opening passage the models had to continue, and in SAGE it is the summary a paragraph was written from. In WildChat the group is the user. A few WildChat users (bots and persona prompts) opened thousands of conversations each, and such a user should count as one source.

Model families are never pooled. Rates are computed for each family with at least 200,000 tokens on its own, and a unit becomes a candidate when at least one family passes the test below. Pooling would hide habits. Picture a phrase that one family writes in every other answer while the rest never touch it: in the combined counts it would look ordinary.

## Candidates

The basic unit is a lemma n-gram of 1 to 4 words. Text is first cut into segments, runs of words with only spaces or tabs between them. Punctuation and line breaks end a segment, and an n-gram never crosses a comma. Words are reduced to lemmas (simplemma for English), which makes `showcase`, `showcases` and `showcased` one unit. A word with an apostrophe stays as it is, so "don't" is never counted as "do". Names never form units. A word in all capitals, or a capitalized word in the middle of a segment, breaks the n-gram. Code blocks, inline code, URLs and file paths are masked first, in the lab and in the CLI alike. The pack ships its own table from word forms to lemmas, and with it the CLI splits words just as the counting did.

For a unit u and a model family f:

```
rate_L = c_f / N_f                 count of u in family f / tokens of family f
rate_H = balanced human rate       see above; c_H = human count of u
ratio  = rate_L / rate_H
lb     = log2(ratio) - 1.645 * sqrt(1/c_f + 1/(c_H + 0.5)) / ln 2
```

`lb` is a one-sided 95% lower confidence bound on `log2(ratio)`, from the normal approximation for the log ratio of two Poisson counts. A unit is a candidate when `lb >= 1` for some family. Put plainly, the unit has to be at least twice as common in that family's text even at the cautious end of the interval.

Two filters come first, and both try to tell habits from topics. One is about sources. A candidate needs 5 or more occurrences in LLM text, from 5 or more different topic groups, and the family that passes has to use it at least 5 times. For 4-word phrases each of these numbers is 10. The other filter is dispersion. The lab divides the number of documents that contain the unit by the number expected if its occurrences were scattered at random (Poisson) over documents of the observed lengths. The result must be at least 0.4. A topic word clusters, with something like 30 occurrences in 3 documents. A habit turns up in nearly as many documents as it has occurrences.

In a pack of format 1, the Russian one, this is where the work ends. The severity comes from the bound: `lb >= 3` (8x or more at the bound) is an error if two or more families pass and a warning if one does, `lb >= 2` gives a warning and `lb >= 1` an info finding. Format 1 also counts sentence constructions and the style of the whole document, described further down.

## Levels from matched pairs

Large unmatched corpora rank the candidates well, but they cannot tell a habit of the writer from a habit of the topic or genre. A human text and a model text written to the same request can. The English pack takes its levels from such pairs, from three sources:

- the LLMTrace train split, where a topic has a human text and model texts written from scratch;
- HAP-E, where people and four models continued the same openings;
- a corpus of pairs whose human side is Medium articles, FineWeb pages, Stack Overflow and Stack Exchange answers and GitHub READMEs written before 2022-11-30, each with a model text written to the same request (the title of the article, or the question an answer replied to). The tools that build it are in `lab/pairs/`; its texts are not in the repository.

`lab/remeasure/` counts every candidate on both sides the way the CLI reports it. For each entry it computes a Mantel-Haenszel rate ratio over the strata (corpus and kind of text) with its one-sided 95% bounds. The score of an entry is the smaller of its candidate lower bound and the log2 of its paired upper bound: the large corpora rank the entries and the pairs cap them. The ranking is cut where human text of a held-out check split reaches 2.5 error-level findings per 1000 words for `error` and 6 for `warning`. A block of new phrases that current models use and the candidates lack is added and checked on the corpus of pairs: it has to occur in every kind of text and in texts of at least three models.

`lab/pack_levels.py` then applies the paired test. An entry keeps its level only when its paired lower bound is at least 2, it occurs in at least 30 model documents, and it is seen in at least 6 strata and more often on the model side in at least three quarters of them. An error that fails becomes a warning, and a warning that fails becomes silent. Word entries that the texts mostly write with a capital letter inside a sentence are names and are dropped: a name says what a text is about. The pack keeps a silent unit only when it contains a shorter unit that fires, because the CLI matches the longest unit first and a longer unit takes its words even when it is silent.

The rules of [`lab/patterns.json`](../lab/patterns.json) are measured on the same pairs by `lab/rules_on_pairs.py`. They match markup and typography (bold text, bold labels, headings, bullets, numbered lists, tables, dashes, curly quotes, arrows, the ellipsis character, emoji, colons and semicolons), four syntax frames such as "not just X but Y" and a list of three, and the moves of current models: "X isn't Y. It's Z.", a correction tacked on after a comma and "not", sentences that open with "Nobody", "None of this" or "Nothing", "You don't need to ...", a count lead-in, a colon lead-in, a paragraph that ends on "That's ...", a heading that opens with What, Why or How, and a paragraph that opens with a bold label. The articles of the corpus were stored without markup, so the rules that read markup, the heading rule among them, are measured without them. The heading rule's evidence comes from texts read once; in a handbook people title sections "What to check" too, so `check --use looked-up` reports it as a warning, and `done` checks with the use on the card. For each rule the script writes the human rate, the paired rate ratio and its lower bound (the 5th percentile of 2000 resamples of whole pairs) and the level:

| Level | Condition |
|---|---|
| `error` | lower bound at least 4 and at most 0.25 matches per 1000 human words |
| `warning` | lower bound at least 2: the model rate is at least twice the human rate |
| silent | anything else |

A rule found by searching the same pairs has to clear every threshold by a factor of 1.25. Then the whole pack runs over every human text. While error-level findings go over 4 per 1000 words overall or 5 for one kind of text, the error-level rule with the most findings there drops to a warning. In the English pack that ships, the human texts get 0.8 error-level findings per 1000 words: 1 in articles, 0.66 in answers and 0.51 in READMEs. In a pack of format 2, markup rules other than the table rule do not look inside code blocks and tables.

The em dash rule and the two rules on descriptions are policy rules, which stand on the owner's word alone. They are always errors, they count neither toward the score nor toward the false-alarm budget, and their messages give no ratio. The em dash (U+2014) is an error everywhere, even inside code. The other two mark a phrase with no verb of its own that a comma or a dash sets off after a noun or a clause, in the middle of a sentence or at its end. `move.hung-on` sees an apposition ("Joss Whitcombe, the editor, said yes") and a measure or a state ("we found a pallet of 96 jars of it, 3 days past its date"). `move.hung-on-ing` sees a participle in -ing or a past participle, after a noun ("Small statistical models in the CLI, built from billions of words, mark ...") or after a clause ("I've spent my Saturdays at the food bank, sorting donations and packing bags"). The owner grants that people wrote like this before. He forbids it because models use it so much that a text with it is now taken for LLM writing. The repairs stay free: a clause with its verb ("which were built from ...", "that was 3 days past its date"), a sentence of its own, or the description before the noun.

The two rules leave alone a participle that opens the sentence, lists (three parts or more, or two -ing or noun phrases joined by "and" or "or" after one verb or preposition), a second clause with a verb of its own, a gerund that is the subject of the next verb, a relative clause, an address or a date, direct address and what follows a colon. Participles that have become prepositions ("including", "according to", "depending on", "given") are left alone too. Their detector knows only closed classes of words: articles, possessives, pronouns, auxiliaries, prepositions, conjunctions, subordinators, numbers, quantifiers, and the irregular verb forms of English, which tell a participle from a past tense and a comma splice from a description. Where these cannot tell a description from a clause, a list or a name, it says nothing. All 148 hits on the human texts of the training corpus were read. Four of them are plain sentences: two lists of nouns without "and", a list of -ing phrases after an inverted clause, and a clause with its verb left out.

The measurements do not carry these rules. The first version of the rule, which saw a description after the last comma only, measured 5.15 on the corpus of pairs, with a lower bound of 2.17. The examiner's held-out set does not confirm that number. People wrote the construction there at least as often as models did: it came 0.120 times per 1000 words in 607 human texts and 0.091 times in 195 model texts. On the training pairs, `move.hung-on` now measures 1.72 with a lower bound of 0.86, and `move.hung-on-ing` 0.84 with a lower bound of 0.55. By kind, on the training corpus of 893 human texts (319,381 words) and 299 model texts (113,269 words):

| Kind | Rule | Human, per 1000 words | Model, per 1000 words | Human texts with a hit |
|---|---|---|---|---|
| apposition | `move.hung-on` | 0.122 | 0.185 | 39 (4.4%) |
| measure or state | `move.hung-on` | 0.041 | 0.026 | 13 (1.5%) |
| participle in -ing | `move.hung-on-ing` | 0.229 | 0.132 | 60 (6.7%) |
| past participle | `move.hung-on-ing` | 0.072 | 0.141 | 21 (2.4%) |
| all four | | 0.463 | 0.486 | 123 (13.8%) |
| participle used as a preposition (left alone) | none | 0.056 | 0.106 | 18 (2.0%) |

The two rules mark 123 of the 893 texts that people wrote (13.8%), and with the em dash the policy rules mark 219 (24.5%). Without the two rules the CLI exits with 1 on 270 human texts (30.2%), with them on 334 (37.4%).

## At check time

The CLI masks code, URLs and paths, cuts the text into segments, maps word forms to lemmas with the pack's table and looks up n-grams from the longest to the shortest. When a 4-word phrase matches, its words are not reported again one by one. Then it runs the rules.

Two more filters work per document. A single word repeated 3 or more times, at 6 or more per 1000 words, is what the text is about, and the CLI skips it. Units that people use 300 times per million words or more, with a ratio under 8, are reported only where a document overuses them, meaning at least twice and at least three times the count expected for a human text of that length, plus one.

Each finding has a level and a family (word, phrase, move, markup or typography), and the JSON report gives its paragraph and sentence. In English, sentence constructions, document style and rare word pairs are left out of the report; `--pairs` brings the pairs back.

## Rare word pairs

Only this part of a pack comes from human text alone. The lab takes the 16,000 most frequent content lemmas and counts, over the human corpus, how often any two of them stand next to each other within one segment. Names break pairs as they break n-grams. For lemmas a and b, with a first:

```
first(a)  = counted pairs with a in the first position
second(b) = counted pairs with b in the second position
n         = all counted pairs
E(a, b)   = first(a) * second(b) / n     expected count if the two positions were independent
```

A pair can be judged when `E >= 5`. It counts as rare when people wrote it at most E/20 times. The pack ships the margins and a sorted list of the judgeable pairs that people do use. The CLI flags any judgeable pair missing from that list, as a warning when `E >= 50` and as info below that.

The thresholds come from a Poisson model of the count. With E = 5, a pair at chance level goes unseen with probability e^-5, under 1%. For any E under 20 the limit E/20 is below 1, and there rare means never seen.

No LLM text goes into this test, so it can point at pairings of models that were never measured. The price is noise: a fresh pairing from a good human writer is just as unusual. Pair findings therefore go to the agent as hints and stay out of the score, and the message says to keep a pairing if it is deliberate. The English report shows them only with `--pairs`; the Russian report always does.

## Format 1: constructions and document style

The Russian pack has two more kinds of findings.

A sentence skeleton keeps the function words and punctuation, and replaces every other word with `_`. Runs of `_` collapse into one. `^` marks where the sentence starts and `$` where it ends:

```
The fix is not a patch, it is a redesign.
^ the _ is not a _ , it is a _ $
```

The units here are skeleton n-grams of 3 to 6 symbols, with at least two function words or punctuation symbols in each. A construction needs at least 8 occurrences in LLM text from at least 5 topic groups, and its rate is counted per sentence. For the human rate, the pack takes the higher of two numbers: the balanced norm and the rate in conversation.

Document style uses up to eleven features of the running prose: mean sentence length, the coefficient of variation of sentence length and of paragraph length, mean word length, the share of long words, commas, colons and semicolons per sentence, the share of nominalizations, lexical diversity (MATTR over 50-word windows) and the share of function words. `lab/build_docmodel.py` fits the model on paired sources only, cuts each feature into 12 quantile bins and stores the log ratio of the LLM share to the human share for every bin. The CLI clips each of these log ratios to the range from -2 to 2 and adds them up.

## Score and verdict

For English the score is the number of error-level findings per 1000 words. It leaves out the three policy rules. Warnings and info findings show where to look and add nothing.

For Russian the score is a sum per 100 words:

```
lexScore = 100 / words * sum over scored findings of min(log2(x), 6)
score    = lexScore + w * docScore
```

Here x is the measured ratio of a finding (2 when a finding has none), and `lab/tune_doc.py` sets the weight `w` of the style term on the LLMTrace validation split.

The verdict is calibrated on human texts. A score at or below the 75th percentile of human texts is human-like. Up to the 90th percentile it is borderline, and above that llm-like. Without a calibration file the verdict reads "uncalibrated".

<!-- calib -->
`lab/calibrate.py` calibrates the English pack on the training part of the corpus of pairs: 893 human texts and 299 model texts. At least three quarters of the human texts have no error-level finding, so the 75th percentile is 0 and only a text without error-level findings is human-like. The 90th percentile is 3.16 and the 95th 4.53 error-level findings per 1000 words. The model texts have a median of 7.71. `lab/bench.py` calibrated the Russian pack on 840 human texts of its benchmark sets, with cut-offs at 90.4 and 110.5.

<!-- calib -->
By design a tenth of the human texts land above the llm-like line. A writing loop uses the verdict as its stopping point. Authorship is a different question.

## The writing loop

The Agent Skill uses the CLI for more than the check. It has the agent write a text for one reader in eight steps, and three commands hold it to them.

`writehuman reader` writes `reader.md`, a card with the reader's image: one person and how they come to the text, what they know, what they lack to follow it, the goal (what they do or decide, or what they came to find out), the aim of the person who asked (to tell them, and whatever more the request says), what holds the reader (a story, something of theirs at stake, or "nothing more" for a reader who reads it anyway), what the draft holds that is of no use to them, how they use the text (`read once` from the top, or `looked up` for the part that concerns them) and their questions, each with what the answer is for. The lines `Does not know`, `Holds` and `No use` may say "nothing". The questions stand in parts when six do not hold what the reader needs, as in an essay or a README made of sections; a post read once is one part. A line `Part: <name>` opens each part, a part has at most six questions, and the questions are numbered through. In a text that is looked up, the name may be followed by a colon and the task of the reader who comes to that part; in one read once the name stays whole. The command exits 1 until the card is filled in, and it refuses "understand" as a goal and a question without its "so that". Once the facts are decided, the agent writes `Main:`, the short answer to the first question in at most 30 words, and then an answer of at most 40 words to each question that starts where `Main:` stops; where `Main:` is the whole answer to the first question, that question needs no line of its own. A text that is its story, such as an essay or a memoir, says so on the card: `Holds` opens with "the story itself" and names its pieces ("the story itself: the amber light nobody looked at"). Such a card may put a scene line `S<n>` in place of `A<n>` for a piece of the story: in at most 40 words, what happens in the scene and what the reader gets from it. The text tells the scene from the draft rather than answering it. Any other `Holds` takes answers only: a story that serves something else, as in a pitch or a launch post, is carried by an answer. `Aim` plays no part in this.

`writehuman facts draft.md --out facts.md` lists every number, name, code span, path and URL of the draft with the words around it, once each. A clock time with its zone, a date, a number with its unit and a hyphenated identifier are one fact each, capitalized words in a row are one name, a path such as `lab/README.md` is one fact whose words are not listed again as names, and abbreviations the pack knows as common words are left out. On a draft with headings the lines stand under the headings where their facts first occur, so that a list of several hundred lines can be decided section by section. It waits for a filled-in card, and it keeps the decisions already on the list when it runs again. The agent marks each line in, with the question it answers, or out, with a reason, and adds the conditions the draft states.

`writehuman done draft.md text.md` refuses until the card has a `Main:` of at most 30 words that holds no fact marked out and an answer or a scene of at most 40 words to every question after the first, every fact is decided, and the facts marked in are in the text and no other fact is. A code span marked in also counts where it stands in a code block of the text, and a code block made of the list's code spans, one per line, is no new fact. An answer has to hold a fact marked in for its question unless `Main:` holds them all. The first paragraph has to hold the facts of `Main:`. The text must not be the draft's own sentences: it is refused when 90% of its words stand in runs of six or more words in a row that the draft has too, a count that joining or splitting sentences does not change. Honest texts told in the author's words reach 80%, and a draft handed back with its sentences joined has 96%. When two code blocks of the draft open with the same line, the list shows them alike, and its first such line stands for the first block, the second for the second. Its words outside code blocks and tables are at most one and a half times the words of the answers, and never fewer than `Main:` and the answers together, so a text that is exactly `Main:` and the answers always fits. A scene may take four times the words of its line, since telling takes room that saying does not, and a text with scenes is never longer than its draft. A scene buys that room only when its line names a fact of the list that stands in the text; a scene line that names none counts as an answer, and the command says so. A text that the card says is looked up may add 10 words for every fact that `facts` listed from the draft, that is marked in and stands in the text, and that neither `Main:` nor an answer holds: such a fact is working material, a step, a setting, a value or a limit, and brings the few words that say what it is. Each fact counts once. The command prints the limit with its parts. The limit is no target: a text that ends within 10 words of it, or 2% of a long one, gets a note asking whether it was written to the count. A card read once in parts gets a note with the words that its questions past the sixth add to the limit, as a thing to check, unless its `Holds` opens with "the story itself": an essay is where parts belong. A text that is looked up and runs past 120 words needs a heading, a list or a table, `note.md` has to name every fact marked out, and the check must find no error-level finding. The command prints the numbers it went by and the shape of the text. For a card in parts it prints each part's name and the words of its answers, and when the text has a heading for each part in the card's order, the words of each section, with a note where a section has more than twice the words of its answers; nothing is refused by part. Under `openings:` it prints the headings and the first sentence of each paragraph, and under `said again?` the sentences of running text further down whose listed facts the first paragraph already holds. On a text of 10,000 words `facts`, `check` and `done` each take less than two seconds.

## The fact diff

A rewrite can damage facts. `writehuman diff original.md draft.md` pulls anchors out of both texts: fenced and inline code, URLs, file paths, hex hashes of 7 to 40 characters, numbers with their unit or percent sign, and names. Names here are all-caps words, CamelCase words and capitalized words that do not start a sentence. Markdown markers are blanked before the search. The two texts are compared by presence, and a fact mentioned twice and kept once is not lost. Each lost anchor is an error and makes the command exit with code 1. Each new one is a warning to check that it was not made up. The command also prints the length of both texts.

## Benchmark

`lab/bench.py` measures how well a pack of format 1 separates LLM text from human text on held-out sets that never feed the packs, the document models or the style weight: the LLMTrace test split, held-out HAP-E openings and a SAGE domain that the build leaves out. For each set it reports AUROC, the probability that a random LLM text scores higher than a random human text, with ties counted as half, and the share of LLM texts caught at 5% and 10% false positives on human texts. A full run also writes the calibration files. The English pack of format 2 is not scored this way; its calibration comes from `lab/calibrate.py` on the corpus of pairs.

The lab needs Python 3.11 or newer. `bench.py`, `rules_on_pairs.py` and `calibrate.py` run the TypeScript source of the CLI as is, and for that Node.js 23.6 or newer is required (the `NODE` variable picks the binary). Packs are build outputs and are not in git. They ship with the npm package. The steps, options and disk space for every build are in [lab/README.md](../lab/README.md).

## Known limits

Rare words and domain terms get flagged at times. The balanced norm and the matched pairs reduce this without removing it, and a field with its own jargon can still look odd next to general text.

Short texts give noisy scores. In a reply of a few sentences, one error-level finding decides the verdict.

A score is not proof of authorship. The verdict thresholds come from human texts, and by design a tenth of them land above the llm-like line. writehuman is meant for editing a draft. Do not use it to judge the person who wrote one.

A pack only knows the habits of the models in its corpus and its pairs. Rare word pairs may point the agent to new habits, but they add nothing to the score.
