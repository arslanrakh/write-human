# writehuman

writehuman is a free CLI with an agent skill. It shows your agent where its text sounds machine-made and makes it write for one reader, so any LLM writes like a person. Add the skill and tell your agent "write this with writehuman".

```bash
npx skills add arslanrakh/write-human
```

I built it because I was fed up with slop. The models get smarter and still write the same way. Something `plays a crucial role`, a simple answer comes as three headings and nine bullets, and I close the tab after two sentences. It is the rage quit of a reader who sees a text written for no one. The labs seem to want models that improve themselves and that other agents understand, and people come last, so I stopped waiting. Getting past AI checkers such as Pangram is no goal of mine, because a text can pass one and still be a chore to read.

Small statistical models in the CLI mark each word, phrase and construction that models use far more often than people did, and print the ratio. I built them from billions of words people wrote before ChatGPT and from the text of many LLMs. Here the check finds 11 in 38 words:

```text
In today's fast-paced digital landscape, clear documentation plays a crucial role in fostering collaboration across teams. It's not just about writing things down, it's about creating a shared understanding that empowers developers to navigate complex codebases with confidence.
```

<!-- example -->
```console
$ writehuman check draft.md
draft.md  [en, 38 words]  score 131.6 (human p90 3.16): llm-like  |  error 5, warning 6, info 0
  1:23  error   lex.phrase           "digital landscape"  "digital landscape": 224x more frequent in LLM text than in human text before 2022
  1:62  error   lex.phrase           "plays a crucial role"  "play a crucial role": 36x more frequent in LLM text than in human text before 2022
  1:129  error   lex.phrase           "not just about"  "not just about": 104x more frequent in LLM text than in human text before 2022
  ...
```
<!-- example -->

A harness in the CLI then makes the agent write for a person, who reads one sentence at a time and decides at every paragraph whether to go on, where a model takes in the whole text at once. The agent first draws that reader: what they know, what they came for, what in the draft is of no use to them. That goes, and the text opens with the answer to their first question, in thirty words.

The gate `writehuman done` refuses a text that buries its main point, runs longer than its answers allow, loses or invents a number, or still carries a flagged phrase. Structure for show is cut: a text read once comes out as prose. A design note that hid its proposal in the third section now opens like this:

```text
Mireille Dubois and Jonas Bergstrom propose moving uploaded files from the shared NFS volume to
S3-compatible object storage, and need a decision by 28 April. The volume will be full in about
11 months, it is a single point of failure, and object storage costs less.
```

On six tasks the tool had never seen, texts came out a quarter shorter than the drafts, each opened with its main point, and no number, name or command changed. A long text is taken part by part: a handbook of 10,000 words went through with each of its 213 facts in place.

It is free under the MIT license, with no account and no API key. The CLI is a plain command for any agent and model, and the skill teaches the loop to Claude Code, Codex, Cursor and others. It calls no model and sends nothing anywhere. I use it on my own agents every day and keep improving it: on text people wrote before 2022 its measured rules raise about one false alarm in 1000 words, where the first release raised 65. A text that got the wrong verdict is the best bug report you can send me.

## Try it

The skill installs the CLI from npm and keeps it current (Node.js 18 or newer).

```bash
npx skills add arslanrakh/write-human
```

Without an agent:

```bash
npx -y writehuman check draft.md
```

`npm install -g writehuman` installs it for good.

## Commands

```bash
writehuman check draft.md                  # where the text sounds machine-made, with ratios and a score
writehuman diff original.md draft.md       # numbers, names, code and links a rewrite lost or added
writehuman reader                          # the reader card: write it, or check that it is filled in
writehuman facts draft.md --out facts.md   # every fact of the draft, to keep or drop one by one
writehuman done draft.md text.md           # the gate: passes when card, facts, note and text agree
```

Exit code `0` means all is well, `1` that something is still open and `2` that it could not run, so it fits into CI. The loop the agent follows fits on one page in [skills/writehuman/SKILL.md](skills/writehuman/SKILL.md).

## Limits

The gate counts numbers, names, commands and links, but cannot tell whether a sentence kept its meaning, so check the result against the draft when a mistake would cost you. A score says nothing about who wrote a text. The tool is built for English.

The rules against the em dash and against anything hung on behind a noun or a sentence after a comma ("..., 3 days past its date", "..., sorting donations") are my own and stand on no statistics. People wrote like that before LLMs wore it out, so the check marks these in a quarter of older human texts.

## More

The method and thresholds are in [docs/how-it-works.md](docs/how-it-works.md), the pack build in [lab/README.md](lab/README.md), the releases in [CHANGELOG.md](CHANGELOG.md). Contributors read [CONTRIBUTING.md](CONTRIBUTING.md) and coding agents [AGENTS.md](AGENTS.md). The code is under the [MIT license](LICENSE); [NOTICE](NOTICE) lists the sources of the packs.
