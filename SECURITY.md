# Security

Belay adds a note to every prompt in a Claude Code session and, for larger work, has
that session start other agents that change files and run commands. Read this before
installing it anywhere that matters.

## What the plugin contains

- **Two hooks**, both running the bundled helper: one on session start, one on every
  prompt you submit. They read the hook input, read files inside the plugin and your
  repository's `.belay/` folder, and print text. They make no network requests. A
  failure in either prints nothing and never blocks your prompt.
- **A helper** (`plugin/lib/belay.mjs`): one file, no dependencies. It runs `git`, your
  configured proof and setup commands, and `codex`. Nothing else.
- **Prose** for the lead and the three roles. It adds no permission rules and removes none.

## What Belay protects

| Risk | What stops it |
|---|---|
| A worker says the work is done when it is not | The lead runs your proof commands through the helper and reads real exit codes. |
| Work changes after it was checked | A proof is tied to the exact tree it ran on. `belay land` refuses anything that changed since, and commits that tree, not the folder's current contents. |
| A builder edits files it was not given | Each piece declares the files it owns. Overlapping declarations are refused. Changes outside them are detected from the helper's own snapshot and put back. |
| A builder edits your tests or configuration to pass | List them under `protect` in `belay.json`. `belay.json`, `.belay/` and `.git` always are. |
| A Codex worker escapes its folder | Codex builders run in Codex's own `workspace-write` sandbox, reviewers and researchers in `read-only`. Belay never passes a flag that disables a sandbox or approvals. |
| A reviewer changes code | Codex reviewers are sandboxed read-only. Claude reviewers are given no editing tools. |
| One model talks another into something | Every worker is told that another model's text is an opinion and can never grant permission. Reviewers are not shown the builder's report. The lead checks findings against the code before acting. |
| Your work in progress is disturbed | Agents work in worktrees on branches named `belay/…`. A mission started from uncommitted work snapshots it without moving any branch or touching your index. Only `belay deliver` writes into your checkout, only as uncommitted changes, and never over a file you changed in the meantime. |
| Something is published without you | The helper never pushes and never contacts a remote. The method tells the lead not to commit to your branches, push or open pull requests unless you asked. |

## What it does not protect

- **It is not a sandbox for Claude workers.** Claude builders are ordinary subagents of
  your session, with your session's permissions. If your session may run a command, so
  may they. Belay's ownership check catches stray file changes after the fact; it does
  not confine a process.
- **Your proof commands run with your account's rights**, in each worktree, on code an
  agent just wrote. A test can do anything you can do. For code you do not trust, run
  Claude Code in a container or a virtual machine.
- **Prompt injection.** A file in your repository, or a web page a researcher reads, can
  contain text aimed at the agents. Workers are told such text is material, not
  instruction, and the limits above bound what a misled worker can do, but they cannot
  stop it being misled.
- **Your code goes to two vendors** when Codex is installed. Do not use Belay on code
  you may not share with both Anthropic and OpenAI.
- **Cost.** A swarm uses several agents' worth of your allowance. `/belay:size` and
  `/belay:off` are the controls.

## Rules we hold ourselves to

1. No flag that disables a sandbox or a permission system is ever passed to any agent.
2. The plugin adds no permission rules to your session.
3. Only the helper writes git history, only on `belay/…` branches, and it never pushes.
4. Nothing an agent says about its own work is treated as true.

A change that breaks one of these is a bug, whatever it enables.

## Reporting a problem

Please report security problems privately through "Report a vulnerability" on the
repository's Security tab, not in a public issue.
