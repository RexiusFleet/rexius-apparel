---
name: project-handoff
description: "Prepare the repository for another developer or AI agent to continue. Rewrites HANDOFF.md with current status, unfinished work, branches, commits, pull requests, uncommitted changes, test status, blockers and next steps, and updates other documents where the work made them untrue. Writes documentation only and never commits, pushes, merges or deploys. Use only when the user explicitly invokes project-handoff by name. Do not use merely because a conversation mentions a handoff."
---

# project-handoff

Leave the repository in a state where someone with no access to this conversation can continue.

## Before anything

This skill writes files. Run it only when the user has invoked it by name in this turn. If you
arrived here because the conversation merely mentioned handing off, stop and ask.

## Boundaries

- Documentation changes only. Do not change code, configuration, dependencies, migrations,
  workflows or settings to "tidy up" for the handoff.
- Do not commit, push, merge, open a pull request or deploy. Say what would need committing and
  leave that to the user or a separate authorisation.
- The repository's own instruction file outranks this skill. Follow its rules on what the
  handoff file is for, where history belongs, and what may never be written down.
- The repository may be public. Never write secrets, credentials, personal information about
  customers, applicants, employees or family, financial records, or private conversation into
  any document. Refer to where a credential lives, never its value.
- Do not query production services or read secret files to fill in the handoff. What you did not
  verify goes under "not verified".

## Steps

1. **Read the rules.** `AGENTS.md` (its section on finishing work, if it has one) and the current
   `HANDOFF.md`. Follow the existing handoff's structure and conventions; if the project says to
   rewrite rather than append, rewrite.
2. **Gather facts from the repository, not from memory.** `git status`, `git branch -vv`,
   `git log` for the work since the last handoff, `git stash list`, `git worktree list`,
   `git diff --stat` for uncommitted work. Open pull requests, if you are allowed to query the
   hosting service or already know them from this session.
3. **Work out what is accessible elsewhere.** For each piece of work, state which of these is
   true: merged to the default branch; pushed on a named branch; committed locally only;
   uncommitted in this working tree; in a stash; only in this conversation. Anything below
   "pushed" cannot be seen from another checkout or machine: say so plainly, and say what would
   make it visible.
4. **Write `HANDOFF.md`.** Cover, briefly and concretely:
   - status as of today's date, and which branch or state the file describes;
   - completed since the last handoff (one line each; detail belongs in the changelog);
   - unfinished work: what, where it is, what remains, how to resume;
   - decisions made and why, with a pointer to the fuller record;
   - branches, commits and pull requests that matter, by name or number;
   - uncommitted or unpushed work, from step 3;
   - tests: which ran, results, which did not run and why;
   - blockers and decisions waiting on a person, by role;
   - not verified;
   - recommended next steps, in order.
   If the project's convention is that the handoff on the default branch describes the default
   branch, and you are on a feature branch, put branch-specific status where the project says it
   goes (often the pull request description) and tell the user, rather than describing unmerged
   work as done.
5. **Other documents, only where this work made them untrue.** Changelog, the document that owns
   the subject, a decision note. Do not restructure or polish documents the work did not touch.
6. **Check.** Re-read what you wrote against `git status` and `git log`. Every branch, commit and
   file you name must exist. Nothing sensitive is included.

## Report

- Files changed by this handoff.
- Where the work can be reached from (step 3), and what is at risk of being lost.
- What still needs a commit, push or pull request, for the user to authorise.
- Anything you could not determine.
