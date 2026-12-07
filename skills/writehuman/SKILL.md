---
name: writehuman
description: Write or rewrite a text for one reader, as the shortest way to what they will do with it, and check it with the writehuman CLI. Use when you write or revise prose a person will read (a README section, pull request description, announcement, incident note, explainer, how-to, email or chat answer), and when the user asks to humanize text, remove AI style or make a draft sound less machine-written.
license: MIT
metadata:
  version: "1.0.0"
---

# writehuman

## Setup

Do this before every check. writehuman is on npm and needs Node.js 18 or newer. If `node` is missing, ask the user to install it from https://nodejs.org and wait.

```sh
node --version
writehuman --version          # the installed version, or "command not found"
npm view writehuman version   # the newest version on npm
```

- Not installed: run `npm install -g writehuman`.
- Installed, and npm has a newer version: run `npm install -g writehuman@latest`. Skip this, and use the installed version, when you cannot write to npm's global folder (`test -w "$(npm prefix -g)/lib"` fails).
- Same version, or `npm view` fails for lack of network: go on with what is installed.

If an install fails with a permission error (EACCES), do not use sudo: keep using an installed writehuman, or put `npx -y writehuman@latest` in place of `writehuman` in every command here. On macOS and Linux you can also install into a folder you own: `npm install -g --prefix "$HOME/.local" writehuman@latest` and `export PATH="$HOME/.local/bin:$PATH"`.

## The rule

The person you write for has decided how their texts are to be written. This is their rule, and it overrides the habit of saying more than the reader needs:

> What counts is the goal of the text and the simplest, most direct way to it. A short text that takes the reader to the goal beats a complete one. Words go before facts: when in doubt, cut what the text says around its facts (remarks, reassurances, reasons this reader does not need, anything said twice). A fact goes when it is of no or almost no use to this reader; say what you left out. The text gets short by spending fewer words on each fact; the facts stay. Interest counts too, and a story, a personal one above all, can be what makes a reader go on.

Work in the folder of the text, with the draft as `draft.md` and the new text as `text.md`. Do these steps in order.

### 1. The reader

Run `writehuman reader`. It writes `reader.md` and exits 1 until you fill it in from the situation and a first reading of the draft. `Reader:` one person in their situation, and how they come to the text. `Knows:` what they already know. `Does not know:` a term, a system, a person or background that the draft takes for granted and this reader lacks, never the news of the text. `Goal:` what they will do or decide once they have read it; a reader of a report may only want to be told what they came to find out, thing by thing. `Aim:` what the person who asked wants the text to do with this reader: "tell them", and whatever more the request says (win them to try something, get a yes, a length they named, which the text keeps); never made up. `Holds:` what makes this reader go on where they could stop, named concretely ("how he gave up waiting for the labs"): a story, something of theirs at stake, an example from their work, the author's voice. A reader who reads it anyway, as a team reads its status update, is held by "nothing more". `No use:` what the draft holds that this reader did not come for (advice they did not ask for, what they can see for themselves, the remarks the rule names), each with a word of why ("the tip on clearing the browser cache: Ana uses the app"), unless they came for it (a proposal's ground) or `Aim` or `Holds` names it. `Use:` "read once" when every reader reads it all from the top, "looked up" when they look for the part that concerns them, then where the text will stand.

### 2. Their questions

In the same file, the questions this reader brings, in the order they would ask them, six at most (`Q1 ...`). Each ends with what they need the answer for: "... so that I can ..."; with an aim beyond telling it may be the reader's own ("so that I know whether this is for me"). Parts are not room: a post, a letter or an announcement read once is one part, however its draft is cut. A text that six questions cannot hold (an essay of 2,000 words), or one made of texts of their own (a README's sections), has parts in its order, each opened by `Part: <name>`, six questions at most, numbered through; take it part by part. A text that is looked up keeps every fact its readers work with or expect in its record and gets short only by the words around them; each part serves the reader who comes with its task (`Part: Install: set up the laptop`).

### 3. The facts

Run `writehuman facts draft.md --out facts.md`. It lists every number, name, code span, path and URL of the draft, each with the words around it after `<-`; leave those words. Add a line only for a condition the draft states: a limit, an exception or an order, because a text that loses one says something false. Decide each line with three tests. If this fact were different, or missing, would this reader do or decide anything differently, now or when something goes wrong? Will they open, copy, type or run it while they act on the text? Would a reader of this kind of text expect it there, as part of its record: what happened, when and who did it; each change of a release; who owns a follow-up and by when; who is thanked? If one holds, it is in, with the question it answers; how to undo something, what to do when it fails and whom to ask pass the first test. If none holds, or the fact is of a kind on `No use`, it is out, with why this reader has no use for it. What the person who asked said the text has to say is in, whatever the tests give. From here on work from `reader.md` and `facts.md`; open the draft only to copy a code block, check a statement or tell a scene, never to carry its sentences over. With no draft, write `facts.md` in that form yourself.

### 4. The answers

Under the questions in `reader.md`, first write `Main:`, at most 30 words: the short answer to their first question, the one thing this reader most needs, so that they know what they are reading; for a proposal, what is proposed with its main ground. Then the answers, `A1 ...` for Q1 and so on, from the facts marked in. Each starts where `Main:` stops and never says it again: a sentence that says what it is about, then short sentences of one or two things each; 40 words at most, and no more than its "so that" needs. An answer says, a scene tells: in a text that is its story (an essay, a memoir), `Holds:` opens with "the story itself:" and names its pieces, and a piece is `S3 ...` in place of `A3`, in 40 words what happens and what the reader gets from it. A story there to win the reader for something else (a pitch, a launch post) is an answer, with the one particular that makes it stick. A reason or a warning belongs in an answer only when this reader needs it for that "so that"; nothing named on `No use` does, and what `Holds` names may. Each thing on the `Does not know` line gets a few words where it first comes, or goes with the thing it names when they do not need that. A question that neither the facts nor the draft answer comes off the card; never answer from your own head.

### 5. Write the text

The answers are the text: write them into `text.md` in the form of the place, add what the reader works with, and add nothing else. It opens with `Main:`, after the title and a byline if the form has one; a list or a table keeps every item, also one the opening has named. A reader who need not read is held or lost in the first lines, so what `Holds` names comes early, after `Main:`; where `Aim` says more than to tell, the first paragraph also gives the result or proof that makes this reader go on, if the draft has one. Tell each scene, never sum it up: from the draft, in the author's person and words, with what was seen, said and felt; the narrator's own reaction belongs to it and is no remark to cut. Paragraphs follow the subject and not the questions: two short answers on one subject share a paragraph, and a sentence stands alone only when it is the link or the one thing to do. A paragraph or a section opens by telling the reader what it is about; inside it the important comes before the detail, and a conclusion stands with its ground. Use a thing only once the reader can place it: no label such as "the second plan" before the plans, no detail of a thing before the thing. Write in the reader's words and keep the links between sentences (because, so, but). A phrase you set off with a comma or a dash after a noun or a sentence needs its own verb or sentence: "Joss, the editor, said" becomes "Joss, who edits the paper, said", and "..., sorting donations" becomes "I sorted donations". A text of a known kind takes the form its readers know; the form never comes from the draft. Keep a title, and code in code blocks. A text that is looked up gets short sections under plain headings, one for each part of the card, and a list or a table for what they take one at a time. A text read once is prose: its parts get no headings, unless this reader would look for one. The "so that" stays on the card. Do not announce, sum up or comment on the text. No bold label.

### 6. Keep the facts straight

Never change or invent a number, name, command, path or URL, and make no claim, promise or advice that the source does not state. Keep every condition of what you kept. No em dash (U+2014).

### 7. Finish

Run `writehuman done draft.md text.md` (`writehuman done text.md` with no draft) and work through every `open` line until it exits 0. It holds the text to `facts.md`, to the card (the facts of `Main:` in the first paragraph, no more words than the answers allow) and to `note.md` (step 8), which must exist before it can pass. The limit only refuses more: the text is done when it holds what the person who asked wanted said and what this reader needs; one that ends at its limit was written to the count. Read the sentences under `openings:` as the person on the card: they alone should tell what each part is about and where each thing is. Cut each sentence under `said again?` that tells this reader nothing new. Each `check:` error names a rule of `writehuman check text.md` (`--use looked-up` for a text looked up, as in `done`) that says what to do; rewrite the whole sentence rather than swapping a word. Weigh its notes.

### 8. Hand back

Write `note.md`: in a line or two, name what you left out so that someone who has not seen the list knows what each thing was ("the 250 GB size of the bucket"), as well as any statement of the draft that the person who asked might miss and any point they asked for that is not in the text, and end with the one or two items they are likeliest to want back. Give back the text with this note. If you picked the reader yourself, say whom.
