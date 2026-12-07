# Building language packs

These Python scripts build the language packs that the CLI reads. The CLI does not run them when it checks a text. You only need them if you want to make a pack yourself, try other thresholds, measure a new regex rule or repeat the benchmark.

A pack for language `xx` is up to four files in `packs/`:

| File | Written by | What the CLI does with it |
|---|---|---|
| `xx.json` | `build.py` (format 1), or `pack_levels.py` and `rules_on_pairs.py` (format 2) | words, phrases, sentence constructions and regex rule rates (required) |
| `xx.pairs.bin` | `build.py` | word pairs people use, for the rare-pair check |
| `xx.doc.json` | `build_docmodel.py`, then `tune_doc.py` | document style model and its weight in the score (format 1 only) |
| `xx.calib.json` | `bench.py` (format 1) or `calibrate.py` (format 2) | score percentiles of human texts, which set the verdict |

Without `xx.calib.json` the CLI still lists findings, but the verdict says `uncalibrated`.

There are two pack formats. Format 1 is what `build.py` writes: every word, phrase and sentence skeleton with its ratio and lower bound, measured on unmatched piles of human and LLM text, and the CLI turns the bound into a severity. The Russian pack is in this format. The English pack uses format 2, which holds levels: every word, phrase and rule carries a level, `error`, `warning` or `silent`, that a measurement on matched pairs gave it, and there are no sentence skeletons and no document style model. How it is built is in "The English pack: levels from matched pairs" below; sections 1 to 4 describe format 1.

## Requirements

You need Python 3.11 or newer, [uv](https://docs.astral.sh/uv/) and `curl`, which `fetch_registers.py` uses for downloads. `bench.py`, `tune_doc.py`, `rules_on_pairs.py`, `calibrate.py`, the scripts of `remeasure/` and the tests `test_docfeat.py`, `test_structure.py` and `test_textspec.py` run the TypeScript source of the CLI directly, so they also need Node.js 23.6 or newer. Set `NODE` if the right binary is not the `node` on your `PATH`.

English takes about 12 GB of disk. FineWeb is the largest part at 6 GB, the public LLM corpora need 3.5 GB, Stack Overflow 1.1 GB and the Leipzig sentence files 0.35 GB. The saved counts, the full statistics and the pack add up to less than 1 GB. With every configured language the total is about 28 GB.

You also need a network connection during the build, since `build.py` reads The Pile straight from Hugging Face instead of storing it. Counting uses numpy (`fastcount.py`) and all cores but two. On a 12-core laptop one language takes about 15 minutes once the downloads are done. The rare-pair table alone takes 1 GB of memory.

## Setup

Run everything from `lab/`. The commands below call the virtual environment's Python directly.

```bash
cd lab
uv venv .venv
uv pip install --python .venv/bin/python -r pyproject.toml
```

## 1. Download the corpora

```bash
.venv/bin/python fetch_registers.py en
.venv/bin/python fetch_registers.py llm
```

Files land in `lab/data/`, which git ignores. A file that is already there is not downloaded again, and an interrupted download is redone from scratch.

| Target | Downloads |
|---|---|
| `en` | Leipzig Corpora Collection news 2020, Wikipedia 2016 and web 2018 (one million sentences each, only the sentence file of each archive is kept), two shards of English Stack Overflow posts and three FineWeb shards from the CC-MAIN-2021-43 crawl |
| `llm` | the LLMTrace train, valid and test splits, HAP-E (continuations by GPT-4o, GPT-4o mini and two Llama 3 models, plus the human continuations), SAGE and three shards of WildChat-4.8M |
| `all` | every target above for every configured language |

Other configured languages have targets of their own, and each target is named after its language code. The `llm` target writes one file per configured language, `data/llm_public/<lang>.jsonl`. Each line has the text, the model that wrote it, its domain and a topic group. For LLMTrace the group is the topic. For HAP-E it is the opening that was continued, for SAGE the summary behind the text and for WildChat the user who asked. WildChat answers under 40 words are dropped, and a user can add at most 20.

Stack Overflow is required. It is the typed human text that the typography and Markdown rules are measured against, and `build.py` refuses to count without it. The Pile is not on this list because `build.py` streams it.

## 2. Count words, phrases and constructions

```bash
.venv/bin/python build.py --langs en --public
```

Before it counts anything, `build.py` looks for all the files it needs and names those that are missing. It finds candidates in LLM text first and then counts only those candidates in human text.

| Option | Effect |
|---|---|
| `--langs en` | comma-separated language codes. The default is every configured language (the keys of `LEIPZIG` in `build.py`), and an unknown code stops with the list of codes that can be built. |
| `--public` | public corpora only. Release packs are always built this way. |
| `--from-cache` | skip counting and rebuild the packs from the saved counts in a few minutes. Use the same `--public` setting as the counting run. |

`--from-cache` is the fast way to try a threshold or a different human norm. It reuses the regex rules that were counted, so a new rule in `patterns.json` needs a full counting run.

Three environment variables change a build.

| Variable | Effect |
|---|---|
| `WH_NORM` | With `balanced`, the default, each register that has at least 5 million tokens counts equally in the human norm. `pooled` treats all human text as one sample. |
| `WH_TPL_NORM` | With `chat`, the default, a sentence template must also be rare in conversation. With `allmax` it must be rare in every register. Any other value uses the general norm alone. |
| `WH_HUMAN_TASKS` | Stops the human side after N tasks (text chunks or FineWeb row groups). Handy when you try out a change. |

What a build writes:

| Path | Contents |
|---|---|
| `packs/<lang>.json` | the pack. Everything that describes the LLM corpus (counts, project spread, examples) is dropped. |
| `packs/<lang>.pairs.bin` | sorted uint32 codes of the word pairs people use |
| `lab/data/stats-<lang>-public.json` | the full statistics, with LLM-side counts (`stats-<lang>.json` for a build without `--public`) |
| `lab/data/cache/state-<lang>-public.pkl` | the counts that `--from-cache` reads (`state-<lang>.pkl` without `--public`) |
| `lab/data/samples/` | held-out samples from local agent logs, written only without `--public` |

Corpus sizes go into the statistics file under `corpus`, including the token count of each register. For the English release pack that came to about 2.8 billion tokens of human text (1.61 billion from web pages) and 42 million tokens of LLM text from 11 model families.

## Builds without --public read local agent logs

Without `--public`, `build.py` and `build_docmodel.py` also go through the Claude Code logs of whoever runs them, in `~/.claude/projects`. Assistant answers are added to the LLM side under the Anthropic family. Messages the user typed are added to the typed human baseline. One project in five is held out, and `build.py` saves up to 60 texts per side from those projects in `lab/data/samples/` for the benchmark. Logs of this repository are skipped.

Keep such a pack on your own machine. Its word lists come from private chats, so it must not go into a commit, an issue or a release. Public builds add a `-public` suffix to their caches and statistics, but both kinds write to the same `packs/` directory. Run a `--public` build again before you package anything.

`bench.py` uses the logs too when it finds them. It then adds two sets, `techchat-<lang>` and `owner-<lang>`, and writes their texts to `lab/data/bench/sets/`. Their scores are printed with the other sets, but the calibration never uses them.

## 3. Document style model

```bash
.venv/bin/python build_docmodel.py --langs en --public
.venv/bin/python tune_doc.py
```

`build_docmodel.py` looks at a whole document. It measures up to eleven features. Average sentence length, how much sentence and paragraph lengths vary, average word length and how many words are long. Commas, colons and semicolons per sentence. Nominal style, lexical diversity (MATTR) and how many words are function words. A feature is left out of the model when fewer than 200 documents of either class have a value for it. Paragraph lengths need three paragraphs or more. The English sources have too few such documents. Only paired sources are used, where people and models wrote about the same material, so differences in genre don't leak in. LLMTrace train has human and AI texts on the same topics. HAP-E gives a human continuation and several LLM continuations of one opening (training seeds only). `--per-source` limits LLMTrace to 8000 texts per class and language unless you set it. `--langs` and `--public` work as in `build.py`.

It writes `packs/<lang>.doc.json` without a weight. Until a weight is there, the CLI still lists style findings but adds nothing for them to the score. `tune_doc.py` tries weights from 0 to 45 on the LLMTrace valid split. For each weight it averages the AUROC of the domains, and it writes the best weight into the file. `--n` caps the texts per class, language and domain at 100 unless you set it. No pack or bench set is built from the valid split.

`tune_doc.py` has no `--langs` option. It tunes every language in the valid split and stops when the pack for one of them is missing, so build all configured languages before you run it.

## 4. Benchmark and calibration

```bash
.venv/bin/python bench.py --rebuild-sets
```

`bench.py` runs the CLI on held-out texts and reports how well the score separates LLM text from human text. The public sets come from splits that the build leaves out, and `build.py` never counts a Stack Overflow post that is in a bench set.

| Set | Human side | LLM side |
|---|---|---|
| `llmtrace-<lang>-<domain>` | LLMTrace test split | AI texts on the same topics, balanced over models |
| `hape-en-<genre>` | human continuations of held-out HAP-E seeds | LLM continuations of held-out openings |
| `sage-en-<domain>` | human texts of the SAGE domain left out of the build (`SAGE_BENCH_DOMAINS` in `build.py`) | GPT-4.1, Claude 3.7 Sonnet and Gemini 2.5 Flash |
| `techchat-<lang>` | Stack Overflow posts from before 2022-11-30 that were never counted | Claude Code answers from held-out projects (local logs only) |
| `owner-<lang>` | messages typed by the person who built the pack (local logs only) | Claude Code answers from held-out projects (local logs only) |

Sets are built once and reused on later runs. Pass `--rebuild-sets` to make them again. The random draws use a fixed seed per kind of set. On any machine that has the same source files the public sets come out the same, local logs or not. `--n` is the number of documents per class, 120 by default and half that for HAP-E and SAGE. `--only` keeps sets whose names contain a given string. Write it as `--only=-en`, because argparse takes a separate `-en` for an option. `--tag NAME` saves results to `lab/data/bench/results/NAME.json` (`current` if you leave it out). `--cli-args` passes extra options to the CLI.

For every set the output shows AUROC for the CLI score and for each detector on its own, and the share of LLM texts caught at 5% and 10% false positives on human texts. `WH_BENCH_SCORE` picks the column behind those two rates (default `cli`). Two lines close the output. `MEAN` averages all sets that were run, and `MEAN public` leaves out the ones built from local logs.

A run without `--only` also writes `packs/<lang>.calib.json`. It stores the 50th, 75th, 90th and 95th percentiles of human scores and the LLM median, taken from the public sets only. The CLI calls a text human-like at or below the 75th percentile, borderline up to the 90th and llm-like above that. Like `tune_doc.py`, the benchmark needs a pack for every language that has sets.

## The English pack: levels from matched pairs

A format 1 English pack is measured on unmatched corpora. Many of its error-level entries do not hold up once human and model texts on the same request are compared, and its sentence skeletons add nothing there. The English pack is therefore rebuilt in format 2 from three measurements, each on matched pairs: a human text and a model text written to the same request.

A full `build.py` run needs about 28 GB of corpora. Format 2 does not repeat it: the format 1 pack that `build.py --public` wrote on 2026-10-03 (the English pack of release 0.1.1) is the list of candidates, with their word forms, human rates per million words and unmatched ratios. Keep a copy of it outside `packs/`, since `pack_levels.py` writes over `packs/en.json`.

```bash
# 1. Levels of the words and phrases, from the paired re-measurement (writes $M/work1b/tables/levels_en.tsv)
PACKS=<folder with the candidate en.json> M=<work folder> PAIRS=<corpus of pairs> CUTS=<levels_summary.json of 1b> \
    zsh remeasure/run_all.sh
# 2. The pack: units with their levels, the paired test, names left out, silent units only where they shield
.venv/bin/python pack_levels.py --candidates <candidate en.json> --levels $M/work1b/tables/levels_en.tsv \
    --entries $M/work1b/tables/entries.tsv --entries-before <entries table of 1b> \
    --names-from $M/work1b/docs.jsonl --new-check <corpus of pairs> --out ../packs/en.json
# 3. Levels of the rules of patterns.json, measured on the pairs, and the false-alarm budget
.venv/bin/python rules_on_pairs.py --pairs <corpus of pairs> --pack ../packs/en.json --table rules_en.tsv
# 4. The verdict cut-offs
.venv/bin/python calibrate.py --pairs <corpus of pairs> --pack ../packs/en.json
```

`en.pairs.bin` is the one of the candidate pack, copied as it is; `pack_levels.py` keeps the pair table it needs. Steps 3 and 4 run the CLI from `cli/src`, so they need Node.js 23.6 or newer. Step 3 writes into `en.json` and must follow step 2; run step 4 last.

### Step 1: `remeasure/`

These are the scripts of the paired re-measurement. `prepare.py` builds the matched documents: LLMTrace train (topics with one human row and at least one model row written from scratch), HAP-E (a human continuation and four model continuations of each opening) and the corpus of pairs, with every model passage that copies its human text left out. `collect.ts` counts every candidate on both sides the way the CLI reports it: longest match first, with the CLI's per-document filters. `measure.py` gives each entry a Mantel-Haenszel rate ratio over the strata (corpus and type of text) and its one-sided 95% bounds. The score of an entry is the smaller of its candidate lower bound and the log2 of its paired upper bound, so the large unmatched corpora rank the entries and the pairs cap them. `levels.py` cuts the ranking where human text of the check split (three corpora weighted equally) reaches 2.5 error-level findings per 1000 words for `error` and 6 for `warning`, and adds a block of new phrases that current models use and the candidates lack (`new_units.py`). The other scripts write the report tables (`report.py`, `curves.ts`, `examples.ts`, `family_cut.py`, `plot_curves.py`) and a hand count of ten entries (`handcheck.py`). `run_all.sh` runs everything; it downloads LLMTrace train and HAP-E (about 1 GB) and counts with 8 Node.js workers (`NW`).

The first run of this step, stage 1b, read a word with an apostrophe the way the candidates were counted: "don't" as "do", "it's" as "its", "can't" as "cannot". The CLI now reads such a word as itself (`textspec.keeps_form`), and the pack was measured again on the same pairs with that reading. That second run needs two tables of stage 1b, its `levels_summary.json` and its `entries.tsv` (named `entries_1b.tsv` in the pack's `source`). Keep them outside the new work folder. `CUTS` makes `levels.py` keep the two score cut-offs of 1b instead of choosing them again. The regex rules that `collect.ts` counts have changed since then, so a fresh cut would move entries the new reading never touched.

Without a levels file, `pack_levels.py --cut <cut_pack_cap_ub_noskel.tsv> --error-at 2.5 --warning-at 6` takes the levels straight from a ranking that `report.py` wrote.

### Step 2: `pack_levels.py`

A low score in the levels file only says that the pairs do not contradict an entry, and on current Claude text such entries hit human and model text about equally often (topic phrases, idioms whose human count was too small). `--entries` therefore applies the paired test: an entry keeps its level only when its paired lower bound is at least 2, it occurs in at least 30 model documents, and it is seen in at least 6 strata and more frequent on the model side in at least three quarters of them. An error that fails becomes a warning, and a warning that fails becomes silent. `--entries-before` names the entries table of 1b. An entry that lost more than half of its occurrences on the pairs since then owed most of its candidate numbers to a contraction or a possessive ("its a real" was mostly "it's a real"), so those numbers say nothing about it: it keeps a level only when it passes the paired test, and is silent otherwise. The candidates' own counts cannot be redone without the full corpora, and a phrase written with a contraction ("you don't need a") can only enter as a new entry. The new entries mined from current models have no paired test in that table; `--new-check` keeps one only when the model texts of the corpus of pairs use it in every kind of text and in texts of at least three models. `--names-from` drops word entries that the re-measurement's documents write with a capital letter inside a sentence most of the time: a name says what a text is about and tells nothing of how it is written. Each threshold is an option.

The CLI matches the longest unit first, and a longer unit takes its words even when it is silent, so a shorter unit inside it does not fire. A silent unit therefore matters only when it contains a shorter unit that fires; the others are left out, which gives the same findings as keeping every candidate. Word forms that change no lookup are left out too. Units common in human text (300 per million words or more, unmatched ratio under 8) keep the flag that makes the CLI report them only where a document overuses them.

### Step 3: `rules_on_pairs.py`

Every rule of `patterns.json` for the language is counted on both sides of every pair, as the CLI matches it; rules with a `detector` instead of a regex run `structure.py`. Rules that read markup skip the kinds whose human texts were stored without markup (`--no-markup`, default `article`): every markup rule, and a rule of another kind marked `"reads_markup": true`, such as the heading rule `move.wh-heading`. For each rule it writes into the pack the human rate (per 1000 words of all human texts in the corpus), the paired rate ratio (Mantel-Haenszel over the kinds of text), its lower bound (5th percentile of 2000 resamples of whole pairs, fixed seed) and the level:

| Level | Condition |
|---|---|
| `error` | lower bound at least 4 and at most 0.25 matches per 1000 human words |
| `warning` | lower bound at least 2: the model rate is at least twice the human rate |
| `silent` | anything else |

A rule marked `mined` in `patterns.json` was found by searching the same pairs, so its numbers are optimistic: it has to clear every threshold by a factor of 1.25. A rule marked `policy` is the owner's rule and gets the level `policy` whatever it measures; the table still shows its numbers. There are three. The em dash rule is one. The others mark a phrase without a verb that a comma or a dash sets off after a noun or a clause: `move.hung-on` an apposition or a measure, `move.hung-on-ing` a participle. On the training pairs they measure 1.72 and 0.84, with lower bounds of 0.86 and 0.55, and a held-out set does not show the construction more often in model text. Their messages give no ratio. `structure.hung_spans()` gives every such phrase with its kind, and with `prep_like` also the participles that have become prepositions, which no rule marks. Then the CLI checks every human text with the whole pack and leaves the policy rules out. While error-level findings go over 4 per 1000 words overall or 5 for one kind of text, the error-level rule with the most findings there drops to warning. When words and phrases alone are over the budget, the script says so and exits with 1. The options change every threshold.

With a pack of format 2, markup rules other than the table rule do not look inside code blocks (fenced, or indented after a blank line) and tables, and `rules_on_pairs.py` counts them the same way. A rule entry with `"case": "sensitive"` is matched with case; the others ignore it. An id can have one entry per language: the lab and the CLI pick the entry by language, so two entries with one id must not share a language, and `"*"` counts as every language (`cli/test/text.test.ts` checks this). `md.bold-label` has an English entry measured on pairs and the Russian entry that `build.py` measures.

Rules for the moves of current models carry the baseline `pairs`: `build.py` does not count them, since only matched pairs show them. A rule enters `patterns.json` only after it passed on pairs (the model text has it far more often than its human text, in at least 5% of model texts, for Opus too), never for something people do more often than models, and its message says in one sentence what the writer should do.

### Step 4: `calibrate.py`

The score of a text is its number of error-level findings per 1000 words, without the policy rules. The CLI calls a text human-like up to the 75th percentile of the human scores, borderline up to the 90th and llm-like above. It also prints error-level and warning-level findings per 1000 words for each kind of human text. `bench.py` and `tune_doc.py` are not part of this build.

## A corpus of matched pairs

`pairs/` holds the tools that made the corpus of pairs the English pack was measured on. Human texts written before 2022-11-30 with their paragraphs intact are the anchors: Medium articles and FineWeb pages (articles), Stack Overflow and Stack Exchange answers (answers), and READMEs from GitHub (docs). Each anchor gets a request, the title of the article or the question an answer replied to, with the anchor's length, and a model writes a text to that request: the mirror. Since both sides answer the same request, a feature that is more frequent on the model side belongs to the writer, not to the topic.

```bash
sh pairs/run_all.sh <root> <work dir outside root>   # downloads, candidates, anchors, splits and request batches
python3 -I pairs/place_mirrors.py <batch> <model> --root <root>   # after a model wrote the texts of one batch
```

`download.sh` fetches the sources, the `extract_*.py` scripts turn them into candidate files, and `assemble.py` picks the anchors (deterministic, by salted hashes of their ids), splits them 60/40 into `<root>/corpus/train` and a held-out folder `<root>/examiner/held`, and writes the request batches to `<root>/desk/requests/`. The model texts go to `<root>/desk/out/batch-NN/<id>.md`, and `place_mirrors.py` moves them next to their anchors. The writer should see the request and nothing else. The result is the layout that `rules_on_pairs.py` and `calibrate.py` read: `meta.jsonl` and `anchors/<kind>/<id>.md` for the human texts, `mirrors.jsonl` and `mirrors/<model>/<id>.md` for the model texts. No text of such a corpus goes into the repository.

## Full rebuild

This is the order a release build uses, for every configured language:

```bash
.venv/bin/python fetch_registers.py all
.venv/bin/python build.py --public
.venv/bin/python build_docmodel.py --public
.venv/bin/python tune_doc.py
.venv/bin/python bench.py --rebuild-sets
```

A release calibration comes from public sets alone. `bench.py` skips `techchat-*` and `owner-*` when it writes the calibration files, so sets like these left in `lab/data/bench/sets/` by earlier runs do not change the verdict. They still count in the `MEAN` line, which is why the release numbers come from `MEAN public`.

## Tests

```bash
.venv/bin/python test_fastcount.py en [<corpus of pairs>]
.venv/bin/python test_docfeat.py
.venv/bin/python test_structure.py [<corpus of pairs>]
.venv/bin/python test_textspec.py [<corpus of pairs>]
```

`test_fastcount.py` checks that the vectorized counting in `fastcount.py` gives exactly the counts of the reference code (`build.units_of` and the skeleton functions in `textspec.py`). It reads 20,000 sentences of the Leipzig web corpus, a held-out sample when there is one and a few Markdown edge cases. Pass `en`, because without an argument it tests another language. It needs `fetch_registers.py en` first, unless you name folders after the language: their Markdown files are added, and the Leipzig file may then be missing.

`test_docfeat.py` runs the document features of `docfeat.py` and of `cli/src/docfeat.ts` on the same texts and compares every value. It has a few texts of its own and adds held-out samples from `lab/data/samples` when there are any, so it needs no download. It does need Node.js 23.6 or newer.

`test_structure.py` matches every regex of `patterns.json` with Python and with JavaScript, and runs the paragraphs, sentences and detector rules of `structure.py` and of `cli/src/structure.ts`, on texts of its own and on every Markdown file under the folders you pass. It compares every match and offset. It also needs Node.js 23.6 or newer.

`test_textspec.py` runs `textspec.py` and `cli/src/text.ts` on the same texts: masking, words and their offsets, lookup keys, the lemma of every word under a form table (its own and that of `../packs/en.json`), and the language of every text and of its first 1 to 40 letters. It takes folders like `test_structure.py` and needs no download, but it does need Node.js 23.6 or newer.

All four exit with code 1 on any mismatch. Since `test_fastcount.py` needs the Leipzig download and `test_docfeat.py` needs a recent Node.js, CI only checks that the lab compiles (`python -m py_compile lab/*.py lab/remeasure/*.py lab/pairs/*.py`).

## Files

| File | Role |
|---|---|
| `fetch_registers.py` | downloads, and the site lists that sort FineWeb pages into registers |
| `build.py` | counting, deviation statistics and the pack |
| `fastcount.py` | vectorized counting with numpy |
| `textspec.py` | masking, words, segments, the lemma rule for contractions, language detection and sentence skeletons. It must match `cli/src/text.ts`. |
| `docfeat.py` | document features. It must match `cli/src/docfeat.ts`. |
| `structure.py` | paragraphs, sentences and the rules that need them. It must match `cli/src/structure.ts`. |
| `patterns.json` | regex rules for typography, markup, syntax and moves, shared with the CLI and bundled into it |
| `pack_levels.py`, `rules_on_pairs.py`, `calibrate.py` | the English pack in format 2 |
| `remeasure/` | the paired re-measurement that gives words and phrases their levels |
| `pairs/` | the tools that build a corpus of matched pairs |
| `build_docmodel.py`, `tune_doc.py` | document style model and its weight |
| `bench.py` | benchmark and calibration |
| `test_fastcount.py`, `test_docfeat.py`, `test_structure.py`, `test_textspec.py` | checks that two implementations agree |

Never commit anything from `lab/data/`. It holds downloaded corpora, counts and, after a build without `--public`, text from local agent logs.
