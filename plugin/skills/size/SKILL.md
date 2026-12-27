---
name: size
description: Set how large a swarm Belay may use in this project: small, medium or large.
argument-hint: "small | medium | large"
disable-model-invocation: true
---

The person asked for size: $ARGUMENTS

If that is `small`, `medium` or `large`, run `belay size $ARGUMENTS` and confirm in one line what it means: small is one researcher and up to two workers at once; medium is up to four researchers and five workers at once; large is up to eight researchers and twelve workers at once, and one more review of the whole. Larger swarms use proportionally more of their Claude and Codex allowance. If it is anything else, show the current size (`belay state --json`) and the three choices.
