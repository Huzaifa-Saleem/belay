---
name: status
description: Show whether Belay is on, its size, what it will use as proof, and the state of the current mission.
disable-model-invocation: true
---

Run `belay doctor` and `belay status`. Tell the person, in a few lines: whether Belay is on and at what size; whether Codex is available; which commands count as proof (and, if none are configured, that results cannot be verified until `proof` is added to `belay.json`); and, if there is a mission, each piece with who built it, whether its proof passed and whether it has landed.
