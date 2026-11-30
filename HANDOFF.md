# Handoff: where development stands

A snapshot, rewritten whenever the state changes. It is not a history; that is [CHANGELOG.md](CHANGELOG.md) and `git log`.

**Updated:** 2026-11-29, by Claude Code.

## State of the app

- Live and in daily use at https://rexiusfleet.github.io/rexius-apparel/, from `main`. The page itself last changed on 2026-11-29.
- The database, the three Edge Functions and the page are in step as far as the repository shows. The last SQL file is `20261127120000_checkout_cost_from_database.sql`. The repository can't confirm it has been run on the live project; the owner knows.
- No known bugs are recorded. The four page faults the 2026-11-28 review found were fixed in the page on 2026-11-29.

## Just done

- **Guardrails for AI tools** on 2026-11-29, matching the other Rexius app: `.claude/settings.json`, `.github/CODEOWNERS`, and four additions to AGENTS.md (*Boundaries* and *Git*). The settings were not tried in a live session; they take effect in a new one. No equivalent settings exist yet for Codex, Gemini or Antigravity.
- **Six shared skills** copied in from the other Rexius app's repository on 2026-11-29: procedures in `.agents/skills/`, Claude Code pointers in `.claude/skills/` (AGENTS.md, *Shared skills*). Not yet tried from a new session in any tool.
- **Whole-project review** on 2026-11-28: tests, database, page, Edge Functions and documents. The ten rules in AGENTS.md hold. What it found is recorded in [docs/BILLING-LOGIC.md](docs/BILLING-LOGIC.md) (12 to 15), and as decisions 19 to 21 and proposals in [ROADMAP.md](ROADMAP.md). Wrong statements in the manual about which SQL files are safe to run again were corrected. 
- **Four page fixes from that review** ([CHANGELOG.md](CHANGELOG.md)): the check out confirmation shows only what was recorded; Adjust count uses the count at the moment of saving; a second tap can't save an adjustment, overflow move, packing slip or invoice twice; Receive only sends a cost that was typed. Page only: no SQL to run and no function to deploy. Tried in the page with a stand-in for the database, not against the live project.
- **Tests run on GitHub** on every push and pull request since 2026-11-28 (`.github/workflows/tests.yml`, the **Tests** job).
- **Shared documentation set**, merged to `main` on 2026-11-28: `AGENTS.md` as the one set of instructions, `CLAUDE.md` and `GEMINI.md` reduced to pointers, plus `SPEC.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `CHANGELOG.md`, `docs/` and `notes/`. No code, SQL or configuration changed.
- Before that, on `main`: the database now sets every check out's cost and time; libraries are fingerprinted; saved SQL tests were added; backups were documented.

## In progress

Nothing else. The other local `claude/…` branches and worktrees are all behind `main` with no commits of their own; they are leftovers from finished work and can be removed by the owner.

**Local workspace note:** The primary checkout has three untracked files: `.DS_Store`, `files.zip`, and `move_to_apparel_schema.patch`. The archive and patch are dated 2026-10-27 and contain historical copies of the schema move that is already in git. They are not part of `main` or an active branch. Leave them unchanged until the owner chooses whether to archive them outside the checkout or remove them.

## Needs the owner next

1. Have an admin of the GitHub repository switch on the protection for `main` chosen on 2026-11-28 ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)). The login used for development can push but isn't an admin. Until then a failed test doesn't stop a push.
2. Fill in the *not recorded* owners in [docs/OPERATIONS.md](docs/OPERATIONS.md).
3. Take the accounting questions in [ROADMAP.md](ROADMAP.md) (1 to 5, and 19) to accounting.
4. Decide whether the old vendor example left in the git history matters (ROADMAP 17).
5. After the page fixes are live, try one check out, one Adjust count and one Receive in Test mode.
6. Confirm `andy-rexius` is the right GitHub login in `.github/CODEOWNERS`, and decide whether the protection for `main` should also require code-owner review (ROADMAP 23). ROADMAP 22, on connectors, goes to IT with decision 15.
7. Answer ROADMAP 20 and 21: resetting a login the other app shares, and two possibly real details in the manual.

## Things the next person should know

- **The repository is public and Pages serves all of it.** Nothing real goes in any file.
- **The page can only be tried against the live database.** There is no staging copy. Use Test mode, or block network requests.
- **The SQL tests need `npm install` in `testing/sql` first**, once per copy of the repository. All three test files pass as of 2026-11-28 (22 SQL tests, run 20 times in a row after one test that failed now and then was fixed).
- **Gaps that look like bugs but are open decisions:** stock can go below zero; undo deletes; a check out can be saved twice on a lost reply; the saved-report lock is in the page only. See [docs/INVENTORY.md](docs/INVENTORY.md). Don't fix them without being asked.
- **Tool support for `AGENTS.md` hasn't been tried in this repository yet.** Claude Code and Gemini CLI should load it through the `@AGENTS.md` import in `CLAUDE.md` and `GEMINI.md`; Codex, Cursor and Copilot are documented as reading `AGENTS.md` directly; Antigravity is unconfirmed. The first session in each tool should check it can see the rules, and note the result here.

## Work on other branches

When a branch holds unmerged work, list it here with one line on its state, and remove the line when it merges. The detail belongs in that branch's pull request, not here.

| Branch | State |
|---|---|
| None | |
