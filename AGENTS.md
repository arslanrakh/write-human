# writehuman

This file is for coding agents working on the repository. People start with [README.md](README.md) and [CONTRIBUTING.md](CONTRIBUTING.md). `CLAUDE.md` holds one line, `@AGENTS.md`, so Claude Code reads this same file.

writehuman is a statistical linter for prose. Language packs record how often people used words, phrases and sentence constructions before 2022-11-30, and how often LLMs use them. The CLI marks what LLMs write far more often than people did and prints the measured ratio next to every hit. The repository has three parts:

- the CLI in TypeScript (`cli/`), published to npm as `writehuman` as a single bundled file for Node.js 18 or newer
- the Python lab (`lab/`), which downloads public corpora, builds the language packs and runs the benchmark
- the Agent Skill (`skills/writehuman/SKILL.md`), which keeps the CLI up to date and loops over check, rewrite, check

The CLI only looks numbers up in prebuilt packs. It calls no model and makes no network request, and the same input always gives the same report. Keep it that way.

## Layout

| Path | Contents |
|---|---|
| `cli/src/cli.ts` | argument parsing, input and output, exit codes |
| `cli/src/engine.ts` | findings, score and verdict |
| `cli/src/text.ts` | masking of code and URLs, words, sentence skeletons, language detection |
| `cli/src/docfeat.ts` | document style features |
| `cli/src/pack.ts` | finding and loading packs (`WRITEHUMAN_PACKS` overrides the lookup) |
| `cli/src/facts.ts` | numbers, code, paths, URLs, hashes and names for `diff` |
| `cli/src/report.ts` | text and HTML reports |
| `cli/test/` | `node --test` suites, fixture texts and tiny fixture packs |
| `cli/build.mjs` | esbuild script: `dist/writehuman.js`, with `lab/patterns.json` and the version inlined |
| `lab/` | pack builder, benchmark and their tests; see [lab/README.md](lab/README.md) |
| `lab/patterns.json` | regex rules for typography, markup and syntax, read by the lab and the CLI |
| `skills/writehuman/SKILL.md` | the Agent Skill |
| `docs/how-it-works.md` | the method, corpora, thresholds and benchmark |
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
WRITEHUMAN_PACKS="$(npm root -g)/write-human/packs" node cli/src/cli.ts check README.md --lang en
```

`tsconfig.json` is strict and allows erasable syntax only: no enums, no namespaces, no parameter properties. Local imports carry the `.ts` extension. The CLI has no runtime dependencies, and the installed bundle reads nothing but packs and the files it is asked to check.

CI pipelines and the Agent Skill depend on the exit codes. `0` means no error-level findings and `1` means at least one (for `diff`, at least one lost fact). `2` is for usage errors and checks that could not run. The Skill also reads the text report, so if you change its format, update `SKILL.md` to match.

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

Always pass `--public` to `build.py` and `build_docmodel.py`. Without it they read the Claude Code logs of whoever runs them (`~/.claude/projects`), and the packs and samples they write hold private text. `bench.py` has no such switch. If the logs exist, `--rebuild-sets` turns them into `techchat-*` and `owner-*` sets in `lab/data/bench/sets/`. The calibration leaves them out, but their texts are just as private.

Some logic exists twice, in Python for counting and in TypeScript for checking, and both versions must agree:

| Python | TypeScript | Test |
|---|---|---|
| `lab/textspec.py` | `cli/src/text.ts` | `lab/test_fastcount.py en` (needs `fetch_registers.py en`) |
| `lab/docfeat.py` | `cli/src/docfeat.ts` | `lab/test_docfeat.py` (needs Node.js 23.6 or newer) |
| `lab/fastcount.py` | reference code in `lab/build.py` | `lab/test_fastcount.py en` |

When you edit one side, edit the other in the same change and run the matching test. CI only compiles the lab (`python -m py_compile lab/*.py`), so it will not catch a mismatch.

## Rules

- No word lists by hand. Words, phrases and constructions enter a pack only through the lab's statistics. Regex rules go in `lab/patterns.json` with the fields described in CONTRIBUTING.md; the regex has to behave the same in Python `re` and JavaScript, and the CLI ignores a rule until a build has measured it.
- No em dash (U+2014) anywhere in the repository: code, comments, tests, docs and commit messages. Where a test or rule needs the character, write the escape `\u2014`.
- Code, comments, docs, CLI output and commit messages are in English. Other languages appear only in test data and examples.
- Prose docs (`README.md`, `AGENTS.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `docs/how-it-works.md`, `lab/README.md`, `skills/writehuman/SKILL.md`) have to get a `human-like` verdict (101.7 or less) from the English pack. Run `writehuman check <file> --lang en` on each one you change. Rewrite whole sentences where hits pile up.
- Numbers in the docs come from a build. The benchmark tables sit between `<!-- bench -->` markers in `README.md` and `docs/how-it-works.md`, and the verdict cut-offs (101.7 and 133.2) are quoted in several files. Change them only from a new `bench.py` run, and change every copy.
- Note user-visible changes under "Unreleased" in `CHANGELOG.md`.
- Never commit `packs/`, `dist/`, anything under `lab/data/`, packs built without `--public`, samples from agent logs or text from clients or employers.
- `files` in `package.json` decides what goes into the npm package. CI fails when a pack file is missing from it.
- Releases, version bumps and `npm publish` are for the maintainer only (CONTRIBUTING.md, "Releasing"). The version lives in `package.json` and in the `metadata` of `SKILL.md`.
- `pip install writehuman` installs an unrelated PyPI project. `lab/pyproject.toml` only lists the lab's dependencies and is not published.
