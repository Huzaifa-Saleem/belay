---
name: off
description: Switch Belay off for this project. Prompts are then handled the ordinary way, with no swarm.
disable-model-invocation: true
---

Run `belay off`, then tell the person in one line that Belay is off for this project and that `/belay:on` switches it back. If a mission is in progress (`belay status`), say so and ask whether to finish it or leave it.
