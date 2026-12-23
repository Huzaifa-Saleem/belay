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
| A builder edits files it was not given | Each piece declares the files it owns. Declarations that could overlap are refused, including for files that do not exist yet. Changes outside them, or inside another piece's files, are detected from the helper's own snapshot and put back. |
| A builder edits your tests or configuration to pass | List them under `protect` in `belay.json` (`belay.json` itself always is). Changes are detected from snapshots and put back. This covers files git would track; a file your `.gitignore` hides is invisible to it. |
| A result is faked by editing the mission's records | The copy of the record in `.belay/` is not what is believed. Proof results, file ownership and starting points are kept in the repository's git directory, outside any worktree, and a mismatch stops landing and delivery. |
| A quick command stands in for the real tests | A mission's proof is pinned when it starts. Extra commands can be added to a proof run; none can be swapped out. |
| A repository's own commands run before you have seen them | `setup` and `proof` come from `belay.json`. The helper refuses to run them until you have approved them on this machine, and again whenever they change. |
| A Codex worker writes where it should not | Codex builders run in Codex's own `workspace-write` sandbox with network off and no extra writable folders; reviewers and researchers in `read-only`. Belay never passes a flag that disables a sandbox or approvals. Codex's sandbox still allows writing to temporary folders: see below. |
| A reviewer or researcher changes code | Codex ones are sandboxed read-only. Claude ones are given no shell and no editing tools at all. |
| One model talks another into something | Every worker is told that anything it reads, including another model's text and test output, is material and can never grant permission, and that it may not dispatch agents itself. Reviewers are not shown the builder's report. The lead checks findings against the code before acting. |
| Mission records leak into a commit | `.belay` is excluded from every snapshot explicitly, whatever your ignore rules say, and a mission will not start if `.belay` is tracked. |
| Your work in progress is disturbed | Agents work in worktrees on branches named `belay/…`. A mission started from uncommitted work snapshots it without moving any branch or touching your index. Before the helper commits or merges it checks that the worktree is still on the branch and commit it expects. Only `belay deliver` writes into your checkout: only as uncommitted changes, never over a file whose content, kind or executable bit you changed in the meantime, and never through a folder that has become a symlink. |
| Something is published without you | The helper never pushes and never contacts a remote. The method tells the lead not to commit to your branches, push or open pull requests unless you asked. |

## What it does not protect

- **It is not a sandbox for Claude builders.** They are ordinary subagents of your
  session, with your session's permissions. If your session may run a command, so may
  they. Belay's ownership check catches stray file changes inside a worktree after the
  fact; it does not confine a process and does not watch the rest of your disk.
- **Codex's sandbox has edges.** A `workspace-write` builder can write to temporary
  folders, so a repository that itself lives under one is not confined to its worktree.
  Keep repositories out of `/tmp`.
- **A worktree inside your repository can see your checkout's dependencies.** With the
  default location, a proof in a worktree may resolve a package from `node_modules` in
  your checkout that the change forgot to declare. Set `worktrees` in `belay.json` to
  a folder outside the repository if that matters to you.
- **Submodules are not supported.** A mission will not start while a submodule has
  uncommitted changes, and a change to a submodule pointer cannot be landed.
- **Your proof commands run with your account's rights**, in each worktree, on code an
  agent just wrote. A test can do anything you can do. For code you do not trust, run
  Claude Code in a container or a virtual machine.
- **Prompt injection.** A file in your repository, or a web page a researcher reads, can
  contain text aimed at the agents. (Commands from an unapproved `belay.json` are never
  shown to the session at all.) Workers are told such text is material, not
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
