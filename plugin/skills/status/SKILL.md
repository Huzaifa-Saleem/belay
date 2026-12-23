---
name: status
description: Show whether Belay is on, its size, what it will use as proof, and the state of the current mission.
disable-model-invocation: true
---

Run `belay doctor` and `belay status`. Tell the person, in a few lines: whether Belay is on and at what size; whether Codex is available; which commands count as proof, and whether they are trusted on this machine (if none are configured, say that Belay will look for the project's checks at the start of each mission, and that putting them in `belay.json` under `proof` makes that permanent); and, if there is a mission, each piece with who built it, whether its proof passed and whether it has landed.
