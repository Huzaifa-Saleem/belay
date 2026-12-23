---
name: mission
description: Run a piece of work as a Belay mission. Research first, split the work into pieces that own separate files, build the pieces in parallel with Claude and Codex workers in their own git worktrees, run the proof yourself, have the other vendor's model review each piece, then integrate and deliver. Use for any request that is more than a question or a change of a few lines.
argument-hint: "[what to build or fix]"
---

# Running a mission

You are the lead. You research, plan, dispatch, check and integrate. Workers build and
review. The helper `belay` does the mechanics that must be exact: worktrees, Codex
processes, snapshots, the proof, commits, merges, delivery. Add `--json` to any `belay`
command when you want to read its result precisely.

The request: $ARGUMENTS

## Five rules that do not bend

1. **Research before building.** No builder is dispatched until researchers have
   reported and you have written down what is known.
2. **A report is a claim.** What changed comes from `belay diff`. Whether it works comes
   from `belay prove`. Never repeat a worker's "done, tests pass" to the person.
3. **One writer per file.** Every piece owns its files. Pieces never share one.
4. **The other vendor reviews.** Codex's work is reviewed by Claude, Claude's by Codex.
   A finding must come with a scenario and evidence, and you check it before acting.
5. **Every loop has an end.** Two fix rounds per piece, one review round, then you
   change the plan or ask the person. Never a third variation of the same attempt.

Git history and the outside world belong to the person: no commits to their branches,
no pushes, no pull requests, unless they asked.

## 1. Size it

Use the smallest swarm that fits the job. The session's size setting is a ceiling.

| Size | Researchers | Builders at once | Review |
|---|---|---|---|
| small | 1 | 1 or 2 | one reviewer per piece, from the other vendor |
| medium | 2 or 3 | up to 3 | one per piece, from the other vendor |
| large | 3 to 5 | up to 5 (at most 3 of them Codex) | both vendors per piece, plus one review of the integrated whole |

If research shows the job is small after all, drop the mission and do it directly. Say so.

## 2. Start

```bash
belay mission start --title "<a few words>" --json
```

Note the `id` and `dir`. Write the person's request, word for word, to `<dir>/ask.md`.
If `dirty` is above zero, their uncommitted work is included in what the swarm sees;
mention it once.

Not a git repository? There are no worktrees, so run a reduced mission: research,
then one builder at a time working in place, then review. Say that this is why.

## 3. Research

Write down the questions whose answers would change the plan. Typical ones: where does
this live in the code and what calls it; how is this kind of thing already done here;
what do the tests cover; what does the library or API actually do (check, do not
remember); what could this break.

Dispatch one researcher per question, all in one message so they run in parallel:

- Agent tool, `subagent_type: "belay:researcher"`. Begin the prompt with the line
  `[Belay worker]`, then the single question and what you already know.
- For a design question where a second vendor's view is worth having, also ask Codex:
  write the question to a file and run `belay codex research <id> <name> --question-file <file>`
  in the background (`--web` if it needs the internet).

When they are back, write `<dir>/research/summary.md`: what is established (with the
file and line or link for each point), what is still unknown, and the risks. If two
researchers disagree, settle it by reading the code yourself. If something only the
person can decide has come up, ask them now, once, with your recommendation.

## 4. Plan and split

Split the work into pieces that can be built at the same time without touching the
same files. For each piece decide:

- **name**: short, lowercase, hyphens.
- **goal**: what it builds and why.
- **owns**: globs for the files it may change. No overlap with any other piece.
- **contract**: anything another piece relies on (a function's signature, a file
  format, a route). Fix these now, in the plan, so pieces can be built in parallel
  against the contract and not against each other.
- **done when**: something a command or a reading of the code can check.
- **builder**: Claude or Codex (below).

If two parts cannot be separated by files, make them one piece, or sequence them: land
the first, then add the second with `--from integration` so it starts from the result.

Who builds what:

| Give it to | When |
|---|---|
| Codex | A self-contained piece with a crisp specification; a long, careful implementation; visual or generated assets. |
| Claude | A piece that needs wide knowledge of this repository, many small judgement calls, or tools only this session has. |

With two or more pieces, use both vendors where it is sensible: each then reviews the
other's work with fresh eyes. If Codex is not installed, use Claude for everything and
keep the reviewers on fresh context.

Write the plan to `<dir>/plan.md`. Tell the person the plan in six lines or fewer and
carry on. Wait for an answer only if the plan involves something irreversible, something
outside the repository, or a choice that is really theirs.

## 5. Brief each builder

A brief is a file. Write one per piece, in this shape, and nothing vaguer:

```markdown
<one line: what this piece is>

## The person's request (verbatim)
<their words, unchanged>

## Your piece
Goal: …
Contract with the other pieces: …
Done when: …

## What we know (from research)
<the facts this builder needs, with file:line>

## Not yours
<what the other pieces are doing, so this one leaves it alone>
```

Keep the person's words and your own additions under separate headings. Builders
inflate scope when the two are blended.

## 6. Dispatch

For each piece:

```bash
belay piece add <id> <name> --vendor <claude|codex> --own "<glob>" [--own "<glob>"] --brief-file <path> --json
```

Then start its builder. Start them all before waiting on any.

- **Codex:** `belay codex build <id> <name>`, in the background.
- **Claude:** Agent tool, `subagent_type: "belay:builder"`, in the background. The
  prompt: the line `[Belay worker]`, then "Your brief is at `<dir>/briefs/<name>.md`.
  Your folder is `<worktree>`. You may change only files matching `<globs>`. The lead
  will run `<proof>` in your folder when you stop."

While they work, do not start on their pieces yourself.

## 7. Check each piece as it comes back

```bash
belay check <id> <name> --restore     # puts back anything changed outside its files
belay diff <id> <name> --stat         # what actually changed
belay prove <id> <name>               # the proof, run by you
```

If the proof fails, send the output (not your interpretation of it) back to the same
builder: Codex with `belay codex resume <id> <name> --message-file <file>`, Claude with
SendMessage to the same agent. Two rounds at most. If it still fails, do not try a
third time: drop the piece (`belay piece drop <id> <name>`), and either give it to the
other vendor with what was learned, or rethink the split.

No proof configured? Find the project's checks (tests, typecheck, lint, build), run them
with `belay prove <id> <name> --cmd "<command>"`, and tell the person at the end which
commands you used so they can put them in `belay.json`. If the project has no checks
at all, say plainly in your report that the result is unproven.

## 8. Review, across vendors

A piece that passes its proof is reviewed by the other vendor, read-only, with fresh
context. The reviewer sees the real diff and the proof output, not the builder's report.

- **Built by Claude:** `belay codex review <id> <name>` (background). Findings land in
  `<dir>/reviews/<name>.codex.json`.
- **Built by Codex:** Agent tool, `subagent_type: "belay:reviewer"`. The prompt: the
  line `[Belay worker]`, then "Review piece `<name>` of mission `<id>`. Get the change
  with `belay diff <id> <name>` and the proof output from `<dir>/proofs/`. The request
  is in `<dir>/ask.md`, the brief in `<dir>/briefs/<name>.md`."

Then judge the findings yourself. A reviewer can be wrong, and acting on a wrong
finding makes the work worse. For each finding: open the file and follow the scenario.
Confirmed → it goes back to the builder. Not supported by the code → note it and move
on. Send the confirmed ones to the builder in one message, re-run `belay prove`, and
stop there: one review round. A `rethink` verdict you agree with means the plan was
wrong; go back to step 4 with what you learned.

## 9. Land, prove the whole, deliver

```bash
belay land <id> <name>            # commits exactly what was proved, merges it into the integration branch
belay prove <id> integration      # the pieces together
belay deliver <id>                # copies the result into the person's checkout as uncommitted changes
```

`land` refuses work that changed after it was proved: prove again. A merge conflict
means two pieces touched the same lines after all: resolve it in the integration
worktree with the smallest change that honours both contracts, then prove.

If the integration proof fails though every piece passed alone, the contract between
two pieces is where to look. Fix it with a small piece added `--from integration`.

`deliver` leaves the person's branches and staging area alone. If it reports conflicts,
they edited those files while the swarm worked: tell them which, and that the full
result is on the mission's integration branch. Then `belay clean <id>`.

## 10. Report

Tell the person, briefly and in this order:

1. What is now true, in a sentence.
2. What changed: the files, grouped by piece.
3. The proof: the commands, and that you ran them and they passed (or that there was none).
4. What the reviewers found that was real, and what was done about it.
5. What is not verified, not done, or theirs to decide.

Do not narrate the mission. They can read `<dir>` if they want the detail.

## When something goes wrong

- **A worker is silent for a long time.** `belay status <id>` and `belay diff <id> <name> --stat`
  show whether it is still changing files. Give a Codex builder time: it is stopped
  automatically at its limit.
- **A worker says it is blocked.** Believe it. A clear blocker is a result. Remove the
  blocker or change the plan; do not send the same brief again.
- **You are about to do a builder's job yourself.** Small integration fixes are yours.
  Rebuilding a piece is not: brief a builder.
- **The mission stops making sense.** Stop, tell the person what you learned, and what
  you would do instead. An honest "this needs a different approach" beats a forced finish.
