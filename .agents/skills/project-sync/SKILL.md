---
name: project-sync
description: "Bring an existing development session up to date after another developer or AI agent changed the repository. Reviews current instructions, the handoff, recent commits, changed files and affected documents, then lists stale assumptions, conflicts and effects on the session's plans. Read-only, with no pull, merge or branch switch. Use only when the user invokes project-sync by name."
---

# project-sync

This session has been running a while, and the repository has moved under it. Find out what
changed and what that does to what you believed and planned. Change nothing.

## Boundaries

- Read-only. Do not pull, merge, rebase, check out, switch branch, stash, reset, or edit files.
  `git fetch` is acceptable (it moves no branch and touches no file) unless the project forbids
  network use.
- The repository's own instruction file outranks this skill.
- Do not query production services, read secret files, or open real personal or financial
  records to work out what changed.
- Another agent's description of its work (a handoff, a commit message, a pull request) is a
  report, not proof. Check it against the diff.

## Steps

1. **Fix the baseline.** Identify the commit this session last knew: the commit you started
   from or last inspected. If you cannot tell, say so and use the merge base of your branch with
   the remote default branch.
2. **See what moved.** After fetching (or noting that you did not): `git status`,
   `git log --oneline <baseline>..<remote default branch>`, the same for your own branch's
   upstream, and `git diff --stat <baseline>..<remote default branch>`. Note new, deleted and
   renamed files, and new branches.
3. **Re-read instructions.** If `AGENTS.md`, a tool-specific instruction file, or `HANDOFF.md`
   changed, read the new version in full and note each rule that is new or different. If they did
   not change, say so and do not re-read.
4. **Read what matters.** Read the diffs of files that this session has edited, plans to edit,
   or relied on, and the documents that own the affected subjects. Skim the rest by name.
5. **Compare with this session.**
   - Stale assumptions: things this session believed (a file's contents, a function's behaviour,
     a rule, the state of a branch or pull request) that are no longer true.
   - Conflicts: files changed both upstream and in this session's uncommitted or unpushed work.
     Name the files and the nature of the overlap. Do not resolve anything.
   - Plans affected: steps this session intended that are now done by someone else, blocked,
     or need to change.
   - Unexplained: changes whose purpose you cannot tell from the repository.

## Report

- **Baseline and now:** the two commits, and whether you fetched.
- **What changed:** grouped by subject, a line each, with who or what made it if evident.
- **Instructions changed:** each new or altered rule.
- **Stale assumptions**, **conflicts**, **plans affected**, **unexplained**: from step 5.
- **What it would take to catch up:** the git operations needed (for example, pull, rebase or
  merge, and in which checkout), as a recommendation only.

Then stop. Do not pull, merge or resume earlier work until the user says to.
