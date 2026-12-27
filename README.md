# Belay

**Every prompt gets a team.**

Belay is a plugin for Claude Code. Once it is installed you work exactly as before: you
type a prompt. What changes is what happens next. Small things are answered directly.
Anything larger is researched first, split into pieces, built in parallel by a swarm of
Claude and Codex agents in separate worktrees, checked against your own tests, reviewed
by the other vendor's model, and only then handed back to you.

There is no dashboard and nothing to operate. You talk to one session. It runs the team.

```
you ─ "add retry with backoff to the upload client, with tests"
 │
 ├─ research      3 researchers, in parallel: where it lives, how errors are handled
 │                here, what the HTTP library really does on timeout
 ├─ plan          3 pieces with separate files and a fixed contract between them
 ├─ build         Codex builds the retry policy  ·  Claude builds a flaky test server
 │                (each in its own worktree, at the same time)
 │                then Claude wires both into the client, starting from their result
 ├─ prove         the lead runs `npm test` itself in each worktree
 ├─ review        Claude reviews Codex's piece  ·  Codex reviews Claude's
 │                (findings need a scenario and evidence, and are checked before use)
 ├─ integrate     pieces land one by one, the proof runs on the whole
 └─ deliver       the result appears in your checkout as uncommitted changes
```

## Install

In Claude Code:

```
/plugin marketplace add Huzaifa-Saleem/belay
/plugin install belay@belay
```

Start a new session in a git repository. That is all. Outside a git repository Belay stays silent.

You need Node 20 or newer and git. For the second vendor, install the
[Codex CLI](https://developers.openai.com/codex) and sign in; without it Belay still
works, with Claude agents only.

## Use

Type what you want. Belay answers with one line saying which way it went:

```
Belay: direct — a one-line fix in a file I have open.
Belay: mission (2 researchers, 2 builders, 2 reviewers) — touches the client and its tests; cause not yet known.
```

It calls you boss. If you would rather be called something else, or nothing, say so in
your `CLAUDE.md`. It never uses the name in files, commits or pull requests.

Every job ends the same way, in a few short lines:

```
Done
- Uploads retry three times, then show the error
- Checked: npm test passed
- Review found 1 real fault, repaired

Left
- Not tried on a slow connection
```

Going to sleep? Say so. It keeps working, makes the choices that can be undone, and holds
anything that needs your yes (pushing, publishing, deleting) for when you are back.

Tell it what proves your code works, once, in `belay.json` at the root of the repository:

```json
{
  "proof": ["npm run typecheck", "npm test"],
  "setup": ["npm ci"]
}
```

`proof` is what the lead runs before it believes anything. `setup` runs once in each
fresh worktree, because a worktree has none of your installed dependencies. The first
time, and whenever these commands change, Belay shows them to you and asks before
running them: they run with your rights. Without a `proof`, Belay looks for your
project's checks and tells you which it used; with none at all it asks before handing
you an unproven result.

| Type | To |
|---|---|
| `/belay:status` | see whether it is on, what it uses as proof, and how the current mission stands |
| `/belay:size small` · `medium` · `large` | cap how big a swarm it may use |
| `/belay:off` · `/belay:on` | switch it off or on for this project |
| `/belay:mission <task>` | start a mission explicitly |

## What it does differently

| | |
|---|---|
| **Research comes first** | No builder starts until researchers have reported and what is known is written down, with file and line for each point. |
| **A swarm, across two vendors** | The work is split into pieces that own separate files, so several agents build at once without colliding. Claude and Codex each get the pieces they suit. |
| **Proof, not claims** | An agent's "done, tests pass" counts for nothing. The lead takes its own snapshot of what changed and runs your proof commands itself. |
| **The other vendor reviews** | Codex's work is reviewed by Claude and Claude's by Codex, from a fresh context, on the real diff. A finding needs a scenario and evidence, and is checked before anyone acts on it. |
| **Exactly what was proved is kept** | A proof is tied to the exact state it ran on. Change a file afterwards and it has to be proved again before it can land. |
| **Your checkout is safe** | Agents work in worktrees. Nothing reaches your files until the whole result has passed, and then it arrives as uncommitted changes. Belay never commits to your branches, pushes, or opens a pull request. |
| **Files, not a UI** | Every mission leaves its request, research, plan, briefs, proof output and reviews in `.belay/missions/<id>/`, as plain files. |

## What it costs

A mission uses more of your Claude and Codex allowance than doing the same thing in one
session: several researchers, several builders, and a reviewer per piece. That is the
trade. To keep it quick, small and medium changes are done directly, every piece moves on by
itself without waiting for the others, the proof and the review run side by side, and
nothing is proved twice on the same files. Belay keeps the cost in check by triaging every prompt (most are answered directly),
by using the smallest swarm that fits, by capping every loop (two fix rounds per piece,
one review round), and by `/belay:size`. Researchers run on a smaller model.

Every prompt also carries a short note, about 200 words, that tells the session how to
triage. `/belay:off` removes it.

## Safety

- Codex workers run in Codex's own sandbox: builders in `workspace-write` (their
  worktree and temporary folders, no network), reviewers and researchers in
  `read-only`. Belay never passes a flag that turns a sandbox or approvals off.
- Claude builders are ordinary Claude Code subagents: they inherit your session's
  permission rules and mode. Belay adds none and removes none. Claude researchers and
  reviewers are given no shell and no editing tools.
- A piece that changes files outside the ones it owns has those changes put back, and
  paths you list under `protect` are put back if any piece touches them. This is
  detection after the fact, from the helper's own snapshots, not confinement.
- `setup` and `proof` commands from a repository are not run until you have approved them.
- The helper never pushes and never touches a remote.

A builder that may run your tests can do whatever your tests can do. Read
[SECURITY.md](SECURITY.md) before using Belay on code you do not trust.

## Status

Version 0.2. See [docs/STATUS.md](docs/STATUS.md) for exactly what has been run and
what has not. macOS and Linux; Windows is untested.

## More

- [docs/DESIGN.md](docs/DESIGN.md): why the process is shaped this way, the evidence behind it, prior art and thanks
- [docs/HELPER.md](docs/HELPER.md): the `belay` helper, command by command
- [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md)

## Licence

MIT. See [LICENSE](LICENSE).

Belay is an independent project, not affiliated with Anthropic or OpenAI. Claude and
Codex are their owners' trademarks.
