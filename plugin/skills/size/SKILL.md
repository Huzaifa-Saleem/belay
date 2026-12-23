---
name: size
description: Set how large a swarm Belay may use in this project: small, medium or large.
argument-hint: "small | medium | large"
disable-model-invocation: true
---

The person asked for size: $ARGUMENTS

If that is `small`, `medium` or `large`, run `belay size $ARGUMENTS` and confirm in one line what it means: small is one researcher and one or two builders; medium is two or three researchers and up to three builders; large is up to five of each with review by both vendors. Larger swarms use proportionally more of their Claude and Codex allowance. If it is anything else, show the current size (`belay state --json`) and the three choices.
