---
name: project-sync
description: "Catch this session up with changes another agent made: stale assumptions, conflicts, plans affected. Read-only; no pull, merge or branch switch. Runs only when typed as /project-sync."
argument-hint: "[baseline commit]"
disable-model-invocation: true
---

This is an adapter. The procedure is kept once, for every AI tool, in
`.agents/skills/project-sync/SKILL.md` at the root of this repository.

Read that file now and follow it exactly. If it is missing, say so and stop; do not carry out the
procedure from memory. Do not copy its contents into this file.

What the user supplied with the command, if anything: $ARGUMENTS
