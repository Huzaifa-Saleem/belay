# Notes for agents working on this repository

Belay is a Claude Code plugin that turns a session into the lead of a swarm of Claude
and Codex workers. If you are an agent changing this repository, read this first.

## Layout

- `plugin/` is the plugin, exactly as it is installed.
  - `skills/mission/SKILL.md`: the method. `agents/`: the roles. Prose, read by models.
  - `hooks/hooks.json`, `lib/directive.md`, `lib/primer.md`: what is added to a session.
  - `lib/belay.mjs`, `bin/belay`: the helper. `lib/worker-rules.md` and
    `lib/review.schema.json` are what it gives Codex workers.
- `docs/HELPER.md` is the helper's contract. `test/` holds its tests.
- `.claude-plugin/marketplace.json` makes the repository installable as a marketplace.

## Checks

```bash
npm test
claude plugin validate plugin
```

Run both before you say something works.

## Things that will bite you

- **Agents use judgment, the helper does exact mechanics.** Do not move a decision that
  must be the same every time into prose, or a judgment call into the helper.
- **`docs/HELPER.md` and `plugin/lib/belay.mjs` change together.** The skill quotes
  helper commands; if you rename one, search the prose for it.
- **`directive.md` is paid for on every prompt.** Each sentence must earn its place.
- **Prose for models is plain.** Say what to do and why. No capitals for emphasis, no
  "CRITICAL". If an instruction needs shouting, it is unclear.
- **The four rules in SECURITY.md are invariants**, not preferences.
- **Tests never call a real model or the network.** They use a fake `codex` on PATH.
