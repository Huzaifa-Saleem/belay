# The helper: `belay`

`plugin/bin/belay` is the one executable the plugin ships. Claude Code puts a plugin's
`bin/` on the Bash tool's PATH, so inside a session it is just `belay`.

The split of work in Belay is strict: **agents use judgment, the helper does exact
mechanics.** Anything that must be the same every time, or must not depend on an
agent telling the truth, lives here: worktrees, running Codex, taking snapshots, running
the proof, checking file ownership, committing, merging, delivering.

- Node 20 or newer, no dependencies, one file: `plugin/lib/belay.mjs`. `plugin/bin/belay`
  is a three-line shell shim that runs it.
- Every command accepts `--json` and then prints exactly one JSON value on stdout.
  Without it, it prints short human-readable text. Errors go to stderr as one line,
  `belay: <what is wrong and what to do>`, with exit code 1 (2 where stated).
- It never pushes, never touches a remote, never runs with any flag that disables a
  sandbox or approvals, and never changes the user's checkout except in `deliver`.
- Every `git` it runs has `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`,
  `GIT_COMMON_DIR` and `GIT_PREFIX` removed from its environment first (then sets its
  own scratch index where needed), uses `-z` wherever it reads file names, and passes
  file names after `--`.

## Files

```
belay.json                      optional, committed by the user (see "Configuration")
.belay/                         never committed: added to <git common dir>/info/exclude
  state.json                    { "enabled": true, "size": "medium" }
  locks/                        one file per running Codex process
  missions/<id>/
    mission.json                the record (below)
    ask.md                      the user's request, verbatim
    briefs/<piece>.md           what a builder was told
    reports/<piece>.md          the builder's own report (a claim, not a fact)
    research/<name>.md          research notes
    reviews/<piece>.<vendor>.json
    proofs/<target>-<n>.log     full output of every proof run
    logs/<piece>.jsonl          raw Codex event stream
  worktrees/<id>/integration    branch belay/<id>/integration
  worktrees/<id>/<piece>        branch belay/<id>/<piece>
```

`mission.json`:

```json
{
  "id": "m-20261223-1702-a3f1",
  "title": "Add retry to the upload client",
  "created": "2026-12-23T17:02:11Z",
  "root": "/abs/repo",
  "base": "<commit: a snapshot of the checkout when the mission started>",
  "head": "<commit the user's checkout was on>",
  "integration": { "branch": "belay/<id>/integration", "worktree": "/abs/.belay/worktrees/<id>/integration", "proof": null },
  "pieces": {
    "client": {
      "vendor": "codex",
      "branch": "belay/<id>/client",
      "worktree": "/abs/.belay/worktrees/<id>/client",
      "base": "<commit the piece started from>",
      "own": ["src/upload/**", "test/upload/**"],
      "session": "<Codex thread id, once known>",
      "proof": { "passed": true, "tree": "<tree id that was proved>", "at": "...", "commands": ["npm test"] },
      "landed": "<commit on the integration branch, once landed>"
    }
  }
}
```

Writes to `mission.json` are atomic (write a temp file, rename) and guarded by a lock
file so two helper processes running at once cannot lose each other's update.

## Snapshots

A **snapshot** is the exact content of a folder as a git tree: tracked and untracked
files, minus ignored ones, written through a scratch index (`GIT_INDEX_FILE` in a temp
folder, seeded by copying the folder's real index if there is one) with `git add -A`
then `git write-tree`. It never touches the real index and never commits. Every
"what changed" question the helper answers is answered by comparing snapshots, never by
asking an agent.

## Configuration

`belay.json` at the repository root, all keys optional:

| Key | Default | Meaning |
|---|---|---|
| `proof` | `[]` | Commands that must all exit 0. Run through `/bin/sh -c`, in order, stopping at the first failure. |
| `setup` | `[]` | Commands run once in every new worktree (installing dependencies). |
| `protect` | `[]` | Globs no piece may change. `.belay/**`, `.git`, `.git/**` and `belay.json` are always protected. |
| `size` | `"medium"` | Default swarm size: `small`, `medium`, `large`. `.belay/state.json` overrides it. |
| `codex.model`, `codex.effort` | unset | Passed to Codex as `-m` and `-c model_reasoning_effort="…"` when set. |
| `codex.maxParallel` | `3` | Codex processes allowed at once. A fourth waits for a free slot. |
| `codex.minutes` | `60` | A Codex process is stopped after this long. |
| `proofSeconds` | `900` | Each proof or setup command is stopped after this long. |

Invalid JSON or a wrong type is an error that names the key.

Globs: `**` any number of folders, `*` anything but `/`, `?` one character. A pattern
with no glob characters also matches everything under it (`test` matches `test/a/b.js`).
Paths are relative to the repository root, with `/` separators.

Proof and setup commands run with `CI=1`, `BELAY_ROOT=<repo>`, `BELAY_MISSION=<id>`,
and with `NODE_TEST_CONTEXT` and the `GIT_*` variables above removed. Each runs in its
own process group, which is killed on timeout.

## Commands

### Session

| Command | Does |
|---|---|
| `belay --version` | Prints `belay <version> (plugin helper)`. |
| `belay doctor` | Checks: inside a git repository with at least one commit; Node version; `codex --version` (missing Codex is a warning, not an error: Belay then uses Claude only); `belay.json` valid; a proof configured (warning if not). Exit 1 only for errors. |
| `belay state` | `{ enabled, size, repo, proof, setup, protect, codex: { found, version } }`. Works outside a repository (`repo: null`). |
| `belay on`, `belay off`, `belay size <small\|medium\|large>` | Update `.belay/state.json`. |
| `belay route` | The `UserPromptSubmit` hook. Reads the hook's JSON from stdin. Prints nothing (exit 0) when: Belay is off; `prompt` is empty; `prompt` starts with `/` or `!`; `prompt` contains the marker `[Belay worker]` (a brief sent to a worker must not start a mission of its own). Otherwise prints `plugin/lib/directive.md` with `{{size}}`, `{{proof}}` (the proof commands joined with ` && `, or `none configured`), `{{codex}}` (`available` or `not installed`) and `{{repo}}` (`yes`/`no`) filled in. Must never fail the prompt: on any internal error print nothing and exit 0. Must finish well under a second (no network, no Codex call beyond a cached lookup). |
| `belay session-start` | The `SessionStart` hook. Reads the hook's JSON from stdin. When Belay is on and `agent_type` is absent or empty (the main session, not a subagent), prints `plugin/lib/primer.md` with the same placeholders plus `{{helper}}` (absolute path of the helper). Otherwise prints nothing. Never fails. |

`directive.md`, `primer.md` and `worker-rules.md` in `plugin/lib/` are prose owned by
someone else. The helper reads them at run time and fills placeholders; if one is
missing it prints nothing (hooks) or fails with a clear message (commands).

### Missions and pieces

| Command | Does |
|---|---|
| `belay mission start --title <text> [--ask-file <path>]` | Requires a git repository with a commit. Makes sure `.belay/` is excluded. Creates the mission folder. **Base:** takes a snapshot of the checkout; if it equals `HEAD`'s tree the base is `HEAD`, otherwise the base is a new commit made with `git commit-tree <snapshot> -p HEAD` (so the swarm sees the user's uncommitted work, and no user branch moves). Creates branch `belay/<id>/integration` at the base and its worktree. Runs `setup` there. Prints `{ id, dir, base, dirty, integration }` where `dirty` is the number of uncommitted paths that were folded into the base. Ids look like `m-YYYYMMDD-HHMM-xxxx` (local time, four random hex digits). |
| `belay mission list` | Missions, newest first: id, title, piece count, how many landed, whether delivered. |
| `belay piece add <id> <name> --vendor <claude\|codex> --own <glob> [--own …] --brief-file <path> [--from integration]` | `name` is lowercase letters, digits and `-`. At least one `--own`. Refuses a glob set that overlaps another unlanded piece's `own` (tested by: does any existing file match both; and are the patterns textually identical). Creates branch `belay/<id>/<name>` and its worktree from the mission base, or from the integration branch's current head with `--from integration`. Runs `setup`. Copies the brief to `briefs/<name>.md`. Prints `{ name, vendor, branch, worktree, brief }`. |
| `belay piece drop <id> <name> [--force]` | Abandons a piece that was not landed: removes its worktree, deletes its branch and marks it `dropped` in the record, which frees its `own` globs for a new piece. Refuses a landed piece. Refuses a piece with changes unless `--force` (so a builder's work is not thrown away by accident). |
| `belay status [<id>]` | With no id, the newest mission. One line per piece: vendor, changed-file count, proof (none / passed / failed / stale = the folder changed since it was proved), landed or not; then the integration proof and whether the mission was delivered. |
| `belay diff <id> <piece\|integration> [--stat] [--max <chars>]` | Snapshot of the target's worktree against its base (for `integration`: the mission base). `--stat` prints one line per file with insertions and deletions. Default `--max` 60000; a longer diff keeps the first 40% and the last 60% with a marker in between. With `--json`: `{ files: [{ path, insertions, deletions, status }], diff }`. |
| `belay check <id> <piece> [--restore]` | Changed paths that are outside the piece's `own` globs, or protected. Exit 0 if none, 2 if any (they are listed). `--restore` puts each back to its content at the piece's base (deleting it if it did not exist there) and then exits 0, listing what it restored. |
| `belay prove <id> <piece\|integration> [--cmd <command> …]` | Commands: `--cmd` if given, else `proof` from `belay.json`; none at all is an error that says how to add one. Takes a snapshot `T1`, runs the commands, takes a snapshot `T2`. If `T1` differs from `T2` the proof itself changed files: run once more and require the snapshot to hold still, else fail with "the proof keeps changing files". Records `{ passed, tree, at, commands }` on the target and writes the full output to `proofs/`. Prints `{ passed, tree, results: [{ command, exitCode, ms, tail, timedOut }] }` (`tail`: the last 6000 characters). Exit 0 if passed, 1 if not. |
| `belay land <id> <piece> [--unproven] [--message <text>]` | Refuses unless: `check` is clean; and the piece has a passing proof whose `tree` equals the worktree's current snapshot (otherwise: "changed since it was proved: run belay prove again"). `--unproven` skips only the proof requirement and marks the commit as unverified. If the snapshot equals the piece base's tree there is nothing to land: say so, exit 0. Otherwise commits **exactly the proved tree** with `git commit-tree <tree> -p <piece base>`, moves the piece's branch to it (`git update-ref`), syncs the piece worktree (`git reset -q`), then in the integration worktree runs `git merge --no-ff` of that branch. On conflict: `git merge --abort`, exit 2, list the conflicted paths. On success records `landed` and clears the integration proof (it is stale now). The commit message is `--message` or the brief's first line, then a blank line, then `Belay piece <name> (<vendor>), mission <id>.` and `Proof passed: <commands>` or `Unverified: no proof was run.` |
| `belay deliver <id> [--unproven] [--dry-run]` | Requires a passing integration proof whose `tree` equals the integration head's tree (or `--unproven`). Copies the result into the user's checkout **as uncommitted changes, without touching the index or any branch**: for each path that differs between the mission base and the integration head, compare the checkout's current file with the base version (by blob id; a missing file equals "absent"). If they match, write the new version (creating folders, keeping the executable bit, recreating symlinks, deleting when the path was removed). If they differ the user changed that file meanwhile: leave it alone and report it as a conflict. Prints `{ applied, conflicts, branch }`. Exit 0 if no conflicts, 2 if any. `--dry-run` reports without writing. Records `delivered` on success. |
| `belay clean <id> [--force]` | Removes the mission's worktrees. Refuses, listing them, if any piece has changes that are not landed, or the mission has landed pieces but was not delivered, unless `--force`. Branches are kept. |

### Codex workers

All four run `codex exec` with stdin as the prompt, in the piece's worktree, wait for a
free slot under `codex.maxParallel` (a lock file per process in `.belay/locks/`,
ignoring locks whose process is gone), stop the process group after `codex.minutes`,
and write the raw `--json` event stream to `logs/`. The first event line carrying a
`thread_id` (or `session_id`) is recorded as the piece's `session`. If `codex` is not
installed they fail with exit 3 and one line saying so.

| Command | Runs | Prompt |
|---|---|---|
| `belay codex build <id> <piece>` | `codex exec --skip-git-repo-check --json -s workspace-write -C <worktree> -o <reports/piece.md> -` | `worker-rules.md` (placeholders: `{{role}}`=`builder`, `{{worktree}}`, `{{own}}`, `{{protect}}`, `{{proof}}`) followed by the brief. |
| `belay codex resume <id> <piece> --message-file <path>` | `codex exec resume <session> --skip-git-repo-check --json -c sandbox_mode="workspace-write" -o <reports/piece.md> -` with the worktree as the working directory. Fails clearly if the piece has no recorded session. | The message. |
| `belay codex review <id> <piece>` | `codex exec --skip-git-repo-check --json -s read-only -C <worktree> --output-schema <plugin/lib/review.schema.json> -o <reviews/piece.codex.json> -` | `worker-rules.md` with `{{role}}`=`reviewer`, then: the user's request (`ask.md`), the brief, the latest proof result for the piece, and the piece's diff (as `belay diff`, max 60000). |
| `belay codex research <id> <name> --question-file <path> [--web]` | `codex exec --skip-git-repo-check --json -s read-only -C <integration worktree> -o <research/name.md> -`, adding `-c web_search=live` with `--web`. | `worker-rules.md` with `{{role}}`=`researcher`, then the question. |

After `build` and `resume` the helper prints `{ piece, exit, report, session, changed: [paths], outside: [paths outside own or protected] }`: its own view from a snapshot, not the worker's account. After `review` it prints the parsed findings, or fails with exit 1 if the file is not valid against the schema. Exit code is Codex's own exit code otherwise.

`review.schema.json` (strict: every property required, no extras):

```json
{ "findings": [ { "file": "…", "line": 0, "severity": "high|medium|low", "summary": "…", "scenario": "concrete input or state and the wrong result", "evidence": "file:line or command output" } ], "verdict": "ship|fix|rethink", "notes": "…" }
```

## Tests

`npm test` runs `node --test "test/**/*.test.mjs"` with no dependencies and no network.
Tests make throwaway repositories under the system temp folder and put a fake `codex`
executable first on `PATH`: a small script that reads its prompt from stdin, prints a
JSON line with a `thread_id`, optionally writes files into its working directory (so
"a Codex builder changed these files" can be staged), and writes its `-o` file.

Cover at least: the route hook's every "print nothing" case and its placeholders; a
mission started from a dirty checkout (the swarm sees the uncommitted work; no user
branch moves; the user's index is untouched); overlapping `--own` refused; `check` and
`--restore`; `prove` binding to a tree and going stale after an edit; a proof that
changes files; `land` refusing unproven or stale work, committing exactly the proved
tree, and reporting a merge conflict; `deliver` writing uncommitted changes, keeping
the executable bit, deleting removed files, and refusing to overwrite a file the user
edited meanwhile; file names with spaces and non-ASCII characters throughout; inherited
`GIT_DIR`/`GIT_WORK_TREE` not redirecting anything; the Codex commands building the
right command line, recording the session, honouring `maxParallel`, and reporting the
helper's own view of what changed; `clean` refusing to drop unlanded work.
