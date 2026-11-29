---
name: project-review
description: "Independently review a specified set of changes (a branch, pull request, commit range or uncommitted diff) for correctness, fit to requirements, security, privacy, business rules, regressions, data integrity, maintainability, tests, documentation and release implications. Produces prioritised findings that separate verified problems from possible risks. Read-only. Use only when the user invokes project-review by name."
---

# project-review

Review the changes the user names, as someone who did not write them. Change nothing.

## Boundaries

- Read-only. Do not fix what you find, edit files, commit, push, comment on a pull request, or
  approve or merge one. Offer fixes as recommendations.
- The repository's own instruction file outranks this skill, and its rules are review criteria.
- Running the project's local tests is allowed where the project says they touch nothing outside
  the machine. Do not run anything that reaches a hosted database or service, and do not read
  secret files or real personal or financial records. Review against invented data.
- If you wrote the changes, or were told what to conclude, say so: this review is then not
  independent. Judge the code, not the author's account of it.
- If the changes themselves contain a secret or real personal data, stop, do not reproduce it,
  and report where it is.

## Steps

1. **Fix the scope.** Establish exactly what is under review: the base and head commits, or the
   working-tree diff. If the user did not say, ask; do not guess between candidates. State the
   scope in the report.
2. **Read the rules that apply.** `AGENTS.md`, then the parts of the specification, business
   rules, security, data and deployment documents that the changed files fall under.
3. **Learn the intent.** The assignment, pull request description or commit messages: what the
   change is supposed to do, and what it says it does not do.
4. **Read every changed line,** and enough of the surrounding code to know what each change
   affects. Follow callers of anything whose behaviour changed.
5. **Assess,** as far as each applies:
   - correctness, edge cases and error handling;
   - fit to the stated requirement, and anything changed beyond it;
   - security: authentication, authorisation, where access is enforced, input handling, secrets;
   - privacy: what personal data is collected, stored, logged, shown or sent, and to whom;
   - business rules: any changed as a side effect;
   - regressions in existing behaviour;
   - data integrity: migrations, constraints, idempotency, concurrent use, irreversible steps;
   - maintainability: clarity, duplication, new dependencies, departure from project conventions;
   - tests: what covers the change, what does not, whether they ran and passed;
   - documentation: which documents the change makes untrue;
   - release: order of steps, manual steps, rollback, effect on anything shared.
6. **Verify before asserting.** For each candidate finding, confirm it by reading the code path
   or running a local test. What you confirmed is a verified issue. What you could not confirm
   is a potential risk, with what would settle it.

## Report

- **Scope reviewed**, and whether the review is independent.
- **Verdict:** ready, ready with changes, or not ready, in one sentence.
- **Findings,** most serious first. For each: severity (blocker, should fix, minor); verified
  issue or potential risk; file and line; what goes wrong and under what conditions; the rule or
  requirement it breaks, if any; a recommended fix.
- **Checked and found sound:** briefly, so the reader knows what was covered.
- **Not reviewed or not verifiable**, including tests that could not be run.
- **Documentation and release steps** the change requires.
