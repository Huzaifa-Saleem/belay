# Design

What Belay is made of, why each part is there, and what it owes to other people's work.

## The idea

Most multi-agent tools are something you operate: a board, a set of panes, a command
per mode. Belay is something you install and then stop thinking about. You keep typing
prompts into one Claude Code session. A hook adds a short note to each prompt; the note
tells the session to triage it and, for anything substantial, to run it as a *mission*.
A skill holds the method. A small helper does the parts that must be exact.

The session you talk to is the lead. It never becomes a worker, and it never takes a
worker's word.

## Three parts

| Part | Where | What it is |
|---|---|---|
| The note | `plugin/hooks/hooks.json`, `plugin/lib/directive.md` | Under 200 words added to every prompt by a `UserPromptSubmit` hook: triage, then either answer directly or run a mission. How a mission runs is said once a session, in `plugin/lib/primer.md`, because most prompts are a few words long and should not each pay for it. |
| The method | `plugin/skills/mission/SKILL.md`, `plugin/agents/` | The mission, step by step, and the three roles: researcher, builder, reviewer. Prose, because it is judgment. |
| The helper | `plugin/bin/belay`, `plugin/lib/belay.mjs` | Worktrees, Codex processes, snapshots, the proof, ownership checks, commits, merges, delivery. Code, because it must be the same every time and must not depend on an agent telling the truth. |

The line between the last two is the design: **agents use judgment, the helper does
exact mechanics.** Whether a split is sensible is judgment. Whether a file changed is
not.

## Why each step is there

**Triage.** Most prompts are questions and small edits. A swarm for those is waste, so
the first decision on every prompt is whether a mission is warranted at all.

**Research first.** A builder that starts from a guess about the codebase builds the
wrong thing confidently. Researchers are cheap, read-only and parallel, and each
answers one question with a file and line or a link. Their gaps ("could not find") are
kept, because the plan has to work around them.

**Pieces that own files.** Parallel agents collide when they share files. Each piece
declares the files it may change; the helper refuses overlapping declarations up front
and puts back anything a builder changes outside its own. Contracts between pieces are
fixed in the plan before anyone builds, so pieces are built against the contract rather
than against each other.

**Worktrees.** Each piece gets its own git worktree and branch, so builders cannot see
or disturb each other or you. A mission started from a checkout with uncommitted work
starts from a snapshot of it, so the swarm sees what you see, and no branch of yours moves.

**Proof by the lead.** The proof commands come from your configuration and are run by
the helper in the piece's worktree. The result is tied to the exact tree it ran on.
If the folder changes afterwards the proof is stale, and landing is refused until it
is run again. What lands is that tree, byte for byte, not whatever is in the folder at
the moment of committing.

**Review by the other vendor.** A reviewer sees the diff the helper took and the proof
output. It is deliberately not shown the builder's report. Its findings must carry a
scenario and evidence, and the lead checks each one against the code before sending
anything back, because a reviewer can make work worse as well as better (see below).

**Bounded loops.** Two fix rounds per piece, one review round, then the plan changes or
the person is asked. Two models asked to keep going will keep going.

**Delivery as uncommitted changes.** The finished result is copied into your checkout
file by file, without touching your index or branches, and only where you have not
edited the file in the meantime. It looks the way a normal Claude Code session leaves
your tree: changes for you to read and commit.

## Evidence

Claims about multi-agent setups are mostly folklore. These are the findings the design
leans on. None is ours and we have not replicated them.

- **Cross-model review can help, and can hurt.** A controlled experiment on 116
  programming problems ([arXiv:2607.21656](https://arxiv.org/abs/2607.21656), July 2026)
  found that Claude reviewing Codex's drafts raised the pass rate from 71.6% to 89.7%,
  while Codex reviewing Claude's drafts lowered it from 91.4% to 82.8%. The reviewers
  there could not run tests, the models have since changed, and the tasks were contest
  problems, not repositories. It is why a finding is never acted on unchecked, and why
  the proof is run again after every fix.
- **Reviewers see more when shown what happened, not only the diff.** A study of
  trajectory-informed review ([arXiv:2611.31316](https://arxiv.org/abs/2611.31316),
  November 2026) reports modest gains in recall over diff-only review in most, not all,
  of its configurations, at a cost in tokens. So reviewers get the proof output with
  the diff.
- **Models find more bugs in another model's code than in their own.** Reported by
  [Greptile](https://www.greptile.com/blog/model-inversion) from their own review data:
  a vendor's blog post, not a controlled study.
- **Agents asked to keep talking keep talking.** OpenAI's own plugin for Claude Code
  warns that its review gate "can create a long-running Claude/Codex loop". Hence the
  fixed bounds.

If you have better evidence, or evidence against any of this, open an issue. The
defaults should follow the data.

## Prior art and thanks

Belay is new code. Few of its ideas are new.

- **[firstmate](https://github.com/kunchenguid/firstmate)** by Kun Chen (MIT). The
  clearest statement of the model Belay follows: one person talks to one agent, which
  delegates to a crew and supervises rather than trusts. Belay borrows its principles
  directly: scripts do exact mechanics and agents do judgment; keep the person's exact
  request separate from the orchestrator's additions; check "done" against git and not
  against the worker's word; "unknown" is not "idle"; refuse to lose work that has not
  landed; the same obstacle twice means stop. Where Belay differs: it is a plugin
  inside the session rather than a home you run from; workers are subagents and
  sandboxed Codex processes rather than terminals; the lead runs the proof itself;
  review crosses vendors; and no worker is started with a permission-bypass flag.
- **[openai/codex-plugin-cc](https://github.com/openai/codex-plugin-cc)**, OpenAI's
  plugin for Claude Code: the simplest way to get one Codex review or hand Codex one
  task from inside Claude Code.
- **[amux](https://github.com/amuxhq/amux)**, **[Conductor](https://www.conductor.build/)**,
  **[Claude Squad](https://github.com/smtg-ai/claude-squad)** and others run many
  agents side by side, or let them message each other, with a person steering. If you
  want to operate a fleet, use one of those.
- **Claude Code's own subagents and workflows.** Belay is built from them. What it adds
  is the second vendor, the proof, and a method that is the same every time.

An earlier version of this project was a stand-alone program that paired one Claude
session with one Codex session over their live protocols, with a dashboard. It worked,
but it was a thing to operate. This version exists because the right amount of
interface turned out to be none.

## What Belay is not

- **Not a sandbox.** See [SECURITY.md](../SECURITY.md).
- **Not autonomous.** It never commits to your branches, pushes, or opens a pull request.
- **Not free.** A mission costs several agents' worth of usage. Triage and size limits
  keep that proportionate; they do not make it small.
