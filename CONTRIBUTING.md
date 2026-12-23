# Contributing

Belay is small on purpose. The most useful contributions are reports of how a mission
went on real work, fixes, and improvements to the method that come with a reason.

## Getting set up

```bash
git clone https://github.com/Huzaifa-Saleem/belay && cd belay
npm test                                  # the helper's tests: no dependencies, no network, no model
claude plugin validate plugin             # Claude Code's own check of the plugin
claude --plugin-dir ./plugin              # try your working copy in a session
```

There is nothing to install and nothing to build. The helper is one file of plain
JavaScript for Node 20 or newer.

## Where things are

| Path | What | Change it when |
|---|---|---|
| `plugin/skills/mission/SKILL.md` | The method the lead follows | A mission went wrong in a way better instructions would have prevented |
| `plugin/agents/*.md` | The three roles | A worker misbehaved in a way its instructions allowed |
| `plugin/lib/directive.md` | The note added to every prompt | Triage is misjudging prompts. Keep it short: every prompt pays for it |
| `plugin/lib/belay.mjs` | The helper | Mechanics are wrong. `docs/HELPER.md` is its contract: change both together |
| `test/` | The helper's tests | Always, with the helper |

## Before you open a pull request

- `npm test` passes and `claude plugin validate plugin` passes.
- A change to the helper has a test and a matching change to `docs/HELPER.md`.
- A change to the method says, in the pull request, what went wrong without it. Prose
  that tells agents what to do is code: it needs a reason to exist, and it is better
  shorter.
- The four rules in [SECURITY.md](SECURITY.md) still hold.

## Reporting how a mission went

`.belay/missions/<id>/` has the request, the research, the plan, the briefs, every proof
run and every review. Before attaching any of it to an issue, read it: it contains your
code and your prompts.
