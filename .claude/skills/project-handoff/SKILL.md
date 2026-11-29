---
name: project-handoff
description: "Rewrite HANDOFF.md and affected documents so another developer or agent can continue. Documentation only; no commit, push, merge or deploy. Runs only when typed as /project-handoff."
argument-hint: "[notes for the next agent]"
disable-model-invocation: true
---

This is an adapter. The procedure is kept once, for every AI tool, in
`.agents/skills/project-handoff/SKILL.md` at the root of this repository.

Read that file now and follow it exactly. If it is missing, say so and stop; do not carry out the
procedure from memory. Do not copy its contents into this file.

What the user supplied with the command, if anything: $ARGUMENTS
