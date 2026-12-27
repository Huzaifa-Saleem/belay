# Status

What has been run, and what has not. Updated with each release.

## 0.3.0

- **Faster.** More prompts are answered directly. Research is skipped when nothing is open.
  Each piece moves on by itself, with its review beside its proof. Low findings no longer
  cost a round. Medium runs up to five workers at once (three before), large up to twelve
  (five before). A proof is not run again on the very same files: `belay land` carries it
  over to integration when nothing else has landed.
- **A short ending.** Every job closes with two lists, Done and Left, one line a point.
- The note on each prompt says to call the person boss, and that a limit they set outranks
  the swarm. How a mission runs moved to the once-a-session primer.
- The method gained "When the person is away".
- The note is no longer added when a background job finishes, which Claude Code also
  delivers as a prompt.

Checked: `npm test` (97 tests) and `claude plugin validate`. Not checked: the new wording in
a fresh session, how much time it saves on a real mission, more than three builders at
once through the plugin, or a mission left to run while the person is away.

## 0.2.0

### Checked by the test suite

`npm test`: 96 tests of the helper, no dependencies, no network, no model. They use
throwaway repositories and a fake `codex`. They cover the per-prompt hook, missions
started from a dirty checkout, trust, the pinned proof, ownership and its overlap
rule, proofs going stale, landing exactly the proved tree, delivery (including files
the user changed meanwhile, the executable bit, symlinked folders, a file becoming a
folder, line-ending and clean/smudge filters, and running it again after a conflict),
a forged result in the mission file, locks under concurrent use, odd file names,
inherited git environment variables, and the Codex command lines.

### Checked by CI

On every pull request the tests run on Linux with Node 20, 22 and 24, and on macOS with
Node 22. (Locally they are run on macOS with Node 24.)

### Checked by hand, with the real tools

With Claude Code 2.1.352 and Codex CLI 0.172.0 on macOS:

- `claude plugin validate` passes for the plugin and for the marketplace file.
- The plugin loaded into a real Claude Code session: a small question was answered
  with "Belay: direct", and with `/belay:off` state the session behaved as if the
  plugin were not there.
- One mission walked through by hand on a scratch repository, command by command as
  the method prescribes, with a **real Codex builder** and a **real Codex reviewer**
  started through the helper: commands refused until trusted; mission started from a
  checkout with uncommitted work; overlapping file claim refused; the builder's changes
  taken from the helper's snapshot; proof run by the lead; review returned in the
  required shape without disturbing the builder's session; land; integration proof;
  delivery. Afterwards the checkout had the result as uncommitted changes, the
  untracked file that was there before was intact, nothing was staged and no commit
  had been made.
- By hand, after the last fixes: a forged "passed" in the mission file was refused at
  landing; a stand-in command could not replace the pinned proof; a proof that leaves a
  file behind left no trace; a file-to-folder swap was delivered cleanly.
- The method itself was used, by hand, to build this plugin: a researcher established
  the plugin formats; Codex built the helper against a written contract; Codex reviewed
  the method and the contract (25 findings, addressed in the contract and the prose);
  Claude reviewed Codex's helper and reproduced 15 defects in throwaway repositories,
  which Codex fixed in one round, each with a test.

### Not yet checked

- **A complete mission driven by a live session through the plugin**, with the lead
  following the skill and dispatching the plugin's own Claude subagents alongside
  Codex. Every part has been run; the whole has not been run in one piece. Expect the
  prose to need tuning.
- Several builders at once on a real repository, and the `large` size.
- Windows.
- Repositories with submodules (refused where they would be unsafe), Git LFS, or very
  large working trees.

If you run one of these, an issue saying how it went is a real contribution.
