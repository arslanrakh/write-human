# writehuman

This file is for coding agents working on the repository. People start with [README.md](README.md) and [CONTRIBUTING.md](CONTRIBUTING.md). `CLAUDE.md` holds one line, `@AGENTS.md`, so Claude Code reads this same file.

writehuman is a statistical linter for prose. Language packs record how often people used words, phrases and sentence constructions before 2022-11-30, and how often LLMs use them. In the English pack every word, phrase and rule carries a level that matched pairs of human and model texts gave it. The CLI marks what LLMs write far more often than people did and prints the measured ratio next to every hit. Its commands `reader`, `facts` and `done` hold an agent to a reader card and to the facts of its draft. The repository has three parts:

- the CLI in TypeScript (`cli/`), published to npm as `writehuman` as a single bundled file for Node.js 18 or newer
- the Python lab (`lab/`), which downloads public corpora, builds the language packs and measures them
- the Agent Skill (`skills/writehuman/SKILL.md`), which keeps the CLI up to date and has an agent write a text for one reader: a reader card with the reader's image and questions, a list of facts with a decision on each, the main point and an answer to each question, the text, and `done` until it exits 0

The CLI only looks numbers up in prebuilt packs. It calls no model and makes no network request, and the same input always gives the same report. Keep it that way.

## Layout

| Path | Contents |
|---|---|
| `cli/src/cli.ts` | argument parsing, input and output, exit codes |
| `cli/src/engine.ts` | findings, score and verdict |
| `cli/src/text.ts` | masking of code and URLs, words, sentence skeletons, language detection |
| `cli/src/structure.ts` | paragraphs, sentences and the detector rules of `lab/patterns.json` |
| `cli/src/docfeat.ts` | document style features |
| `cli/src/pack.ts` | finding and loading packs of format 1 and 2 (`WRITEHUMAN_PACKS` overrides the lookup) |
| `cli/src/facts.ts` | numbers, code, paths, URLs, hashes and names for `diff` |
| `cli/src/gate.ts` | the reader card, the list of facts and `done` |
| `cli/src/report.ts` | text and HTML reports |
| `cli/test/` | `node --test` suites, fixture texts and tiny fixture packs (`fixtures/packs` in format 1, `fixtures/packs2` in format 2) |
| `cli/build.mjs` | esbuild script: `dist/writehuman.js`, with `lab/patterns.json` and the version inlined |
| `lab/` | pack builder, benchmark and their tests; see [lab/README.md](lab/README.md) |
| `lab/remeasure/` | the paired re-measurement that gives English words and phrases their levels |
| `lab/pairs/` | the tools that build a corpus of matched pairs |
| `lab/patterns.json` | regex rules for typography, markup, syntax and moves, read by the lab and the CLI |
| `skills/writehuman/SKILL.md` | the Agent Skill |
| `docs/how-it-works.md` | the method, corpora, thresholds and calibration |
| `packs/`, `dist/` | build outputs, ignored by git; the npm package ships them |

## Build and test the CLI

Development needs Node.js 23.6 or newer, because the sources and tests run as TypeScript by type stripping. CI runs Node.js 24 and then runs the bundle on Node.js 18.

```bash
npm ci
npm run typecheck   # tsc --noEmit over cli/src and cli/test
npm run build       # dist/writehuman.js
npm test            # node --test cli/test/*.test.ts, on the fixture packs
```

The tests need no real packs. The bundle test runs only when `dist/writehuman.js` exists, so build before you test. To run the CLI on real text you need packs, which are not in git. Point the source or the bundle at an installed copy:

```bash
WRITEHUMAN_PACKS="$(npm root -g)/writehuman/packs" node cli/src/cli.ts check README.md --lang en
```

`tsconfig.json` is strict and allows erasable syntax only: no enums, no namespaces, no parameter properties. Local imports carry the `.ts` extension. The CLI has no runtime dependencies, and the installed bundle reads nothing but packs and the files it is asked to work on. For `facts --out` and `done` those include the working files next to the text (`reader.md`, `facts.md`, `note.md`), and `reader` and `facts --out` write the first two.

CI pipelines and the Agent Skill depend on the exit codes. `0` means no error-level findings and `1` means at least one (for `diff`, at least one lost fact; for `reader`, `facts --out` and `done`, something still open). `2` is for usage errors and checks that could not run. The Skill also reads the output of `done` (its `open` lines and what it prints under `openings:` and `said again?`), so if you change its format, update `SKILL.md` to match.

## The lab and the packs

The lab needs Python 3.11 or newer and [uv](https://docs.astral.sh/uv/). Run it from `lab/`:

```bash
uv venv .venv && uv pip install --python .venv/bin/python -r pyproject.toml
.venv/bin/python fetch_registers.py all        # corpora into lab/data/ (about 28 GB for all languages)
.venv/bin/python build.py --public             # packs/<lang>.json and <lang>.pairs.bin
.venv/bin/python build_docmodel.py --public    # packs/<lang>.doc.json
.venv/bin/python tune_doc.py                   # weight of the style term, written into <lang>.doc.json
.venv/bin/python bench.py --rebuild-sets       # benchmark; without --only it writes <lang>.calib.json
```

Two languages are configured, English and Russian (the keys of `LEIPZIG` in `build.py`). `build.py` and `build_docmodel.py` take `--langs en`; `tune_doc.py` and a full `bench.py` need a pack for every language. `build.py --from-cache --public` rebuilds packs from saved counts in minutes, although a new regex rule needs a full counting run. Downloads, disk space, options and environment variables are in [lab/README.md](lab/README.md). Don't start a full build unless the task asks for one: it downloads about 28 GB and counts on all cores but two.

The steps above write packs of format 1, which the Russian pack still is. The English pack is in format 2: it takes the format 1 pack as its candidates and gets its levels from matched pairs, with `remeasure/`, `pack_levels.py`, `rules_on_pairs.py` and `calibrate.py`, which writes `en.calib.json`. The steps are in [lab/README.md](lab/README.md), under "The English pack: levels from matched pairs". No text of a corpus of pairs goes into the repository.

Always pass `--public` to `build.py` and `build_docmodel.py`. Without it they read the Claude Code logs of whoever runs them (`~/.claude/projects`), and the packs and samples they write hold private text. `bench.py` has no such switch. If the logs exist, `--rebuild-sets` turns them into `techchat-*` and `owner-*` sets in `lab/data/bench/sets/`. The calibration leaves them out, but their texts are just as private.

Some logic exists twice, in Python for counting and in TypeScript for checking, and both versions must agree:

| Python | TypeScript | Test |
|---|---|---|
| `lab/textspec.py` | `cli/src/text.ts` | `lab/test_textspec.py`, and `lab/test_fastcount.py en` (needs `fetch_registers.py en`) |
| `lab/structure.py` | `cli/src/structure.ts` | `lab/test_structure.py` (needs Node.js 23.6 or newer) |
| `lab/docfeat.py` | `cli/src/docfeat.ts` | `lab/test_docfeat.py` (needs Node.js 23.6 or newer) |
| `lab/fastcount.py` | reference code in `lab/build.py` | `lab/test_fastcount.py en` |

When you edit one side, edit the other in the same change and run the matching test. CI only compiles the lab (`python -m py_compile lab/*.py lab/remeasure/*.py lab/pairs/*.py`), so it will not catch a mismatch.

## Rules

- No word lists by hand. Words, phrases and constructions enter a pack only through the lab's statistics. Regex rules go in `lab/patterns.json` with the fields described in CONTRIBUTING.md; the regex has to behave the same in Python `re` and JavaScript, and the CLI ignores a rule until a build has measured it.
- No em dash (U+2014) anywhere in the repository: code, comments, tests, docs and commit messages. Where a test or rule needs the character, write the escape `\u2014`.
- Code, comments, docs, CLI output and commit messages are in English. Other languages appear only in test data and examples.
- Prose docs (`README.md`, `AGENTS.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `docs/how-it-works.md`, `lab/README.md`, `skills/writehuman/SKILL.md`) have to pass `writehuman check <file> --lang en` with exit code 0, which means no error-level finding. A doc that is looked up and not read once, such as a handbook, is checked with `--use looked-up`, where a heading that opens with What, Why or How is a warning. Run it on each one you change. Rewrite the whole sentence where a finding sits.
- Numbers in the docs come from a build. The English calibration sits between `<!-- calib -->` markers in `docs/how-it-works.md`, the output of the example in `README.md` sits between `<!-- example -->` markers, and the verdict cut-offs (3.16 for English, 90.4 and 110.5 for Russian) are quoted in several files. Change them only from a new `calibrate.py` or `bench.py` run, and change every copy.
- Note user-visible changes under "Unreleased" in `CHANGELOG.md`.
- Never commit `packs/`, `dist/`, anything under `lab/data/`, packs built without `--public`, samples from agent logs or text from clients or employers.
- `files` in `package.json` decides what goes into the npm package. CI fails when a pack file is missing from it.
- Releases, version bumps and `npm publish` are for the maintainer only (CONTRIBUTING.md, "Releasing"). The version lives in `package.json` and in the `metadata` of `SKILL.md`.
- `pip install writehuman` installs an unrelated PyPI project. `lab/pyproject.toml` only lists the lab's dependencies and is not published.
