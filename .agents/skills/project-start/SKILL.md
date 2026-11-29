---
name: project-start
description: "Orient at the start or resumption of work on a repository. Reads the project's instructions and handoff, inspects git state and outstanding work, reconciles anything remembered from earlier conversations with what the repository says now, then reports and waits for an assignment. Read-only. Use only when the user invokes project-start by name."
---

# project-start

Get oriented in this repository, report where things stand, and wait. Change nothing.

## Boundaries

- Read-only. Do not edit, create or delete files, and do not commit, pull, merge, switch branch,
  stash, install, migrate or deploy.
- The repository's own instruction file (`AGENTS.md`, or whatever the project uses) outranks this
  skill. Where they differ, follow the project and say so.
- Access to the code is not access to production. Do not query hosted databases or services, read
  secret files (`.env`, key files, credential stores), or open real customer, applicant, employee,
  family or financial records. Do not run a command the project marks as needing authorisation.
- Keep one organisation's work apart from another's: do not bring in data, credentials or code
  from a different project or account.

## Steps

1. **Instructions.** Read `AGENTS.md` at the repository root in full, and any tool-specific file
   that applies to you. If there is none, say so and use `README.md`.
2. **Handoff.** Read `HANDOFF.md` if it exists. Note its "last updated" date.
3. **Git state.** Run only commands that change nothing: `git status`, `git branch -vv`,
   `git log --oneline -15`, `git worktree list`, `git stash list`. `git fetch` is acceptable
   (it moves no branch and touches no file) unless the project forbids network use; if you do
   not fetch, say that what you know of the remote may be stale. Then compare the current branch
   with the default branch on the remote: ahead, behind, or diverged.
4. **Outstanding work.** Uncommitted and untracked files, unmerged branches, stashes, other
   worktrees, and whatever the handoff and roadmap list as in progress or next. List open pull
   requests only if the project's instructions or the user allow you to query the hosting service;
   otherwise say it was not checked.
5. **Relevant documents.** From the project's document map, read what the user's stated focus
   touches (given with the invocation, if any). With no focus, read only the specification's
   summary. Do not read everything.
6. **Reconcile.** Anything you carry from an earlier conversation, a memory store or a summary is
   a claim to check, not a fact. Where it differs from the repository, the repository wins: list
   each difference. Also check the handoff against git: a handoff older than the newest commits,
   or naming a branch or pull request that no longer exists, is stale; say where.

## Report

Keep it short; a screen at most.

- **Project:** one or two sentences on what it is.
- **Where you are:** checkout path, branch, relation to the remote default branch, clean or not.
- **Recent changes:** the last few commits that matter, and who or what made them if evident.
- **In progress or outstanding:** including uncommitted work that is not yours.
- **Stale or contradictory:** differences found in step 6, and documents that disagree.
- **Rules to keep in mind:** the three to five project rules most likely to bite on the next task
  (release order, production access, data handling). Point to the section; do not restate it.
- **Not checked:** what you could not or did not verify.

Then stop and ask for the assignment. Do not start any work, however obvious the next step looks.
