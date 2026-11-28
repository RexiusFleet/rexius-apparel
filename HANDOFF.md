# Handoff: where development stands

A snapshot, rewritten whenever the state changes. It is not a history; that is [CHANGELOG.md](CHANGELOG.md) and `git log`.

**Updated:** 2026-11-28, by Claude Code on branch `claude/rexius-ai-agnostic-framework-a57a05`.

## State of the app

- Live and in daily use at https://rexiusfleet.github.io/rexius-apparel/, from `main` at commit `9c379fb` (2026-11-26).
- The database, the three Edge Functions and the page are in step as far as the repository shows. The last SQL file is `20261127120000_checkout_cost_from_database.sql`. The repository can't confirm it has been run on the live project; the owner knows.
- No known bugs are recorded.

## Just done

- **Shared documentation set** (this branch, not yet committed or merged): `AGENTS.md` as the one set of instructions, `CLAUDE.md` and `GEMINI.md` reduced to pointers, plus `SPEC.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `CHANGELOG.md`, `docs/` and `notes/`. No code, SQL or configuration changed.
- Before that, on `main`: the database now sets every check out's cost and time; libraries are fingerprinted; saved SQL tests were added; backups were documented.

## In progress

Nothing else. The other local `claude/…` branches and worktrees are all behind `main` with no commits of their own; they are leftovers from finished work and can be removed by the owner.

## Needs the owner next

1. Review this documentation set and say whether to commit it. Committing it to `main` publishes it, like everything else in the repository.
2. Fill in the *not recorded* owners in [docs/OPERATIONS.md](docs/OPERATIONS.md).
3. Take the accounting questions in [ROADMAP.md](ROADMAP.md) (1 to 5) to accounting.
4. Decide about the vendor example in the manual (ROADMAP 17).

## Things the next person should know

- **The repository is public and Pages serves all of it.** Nothing real goes in any file.
- **The page can only be tried against the live database.** There is no staging copy. Use Test mode, or block network requests.
- **The SQL tests need `npm install` in `testing/sql` first.** They were not run for this documentation work because the packages weren't installed; the two Node tests were run and passed.
- **Gaps that look like bugs but are open decisions:** stock can go below zero; undo deletes; a check out can be saved twice on a lost reply; the saved-report lock is in the page only. See [docs/INVENTORY.md](docs/INVENTORY.md). Don't fix them without being asked.
- **Tool support for `AGENTS.md` hasn't been tried in this repository yet.** Claude Code and Gemini CLI should load it through the `@AGENTS.md` import in `CLAUDE.md` and `GEMINI.md`; Codex, Cursor and Copilot are documented as reading `AGENTS.md` directly; Antigravity is unconfirmed. The first session in each tool should check it can see the rules, and note the result here.

## Work on other branches

When a branch holds unmerged work, list it here with one line on its state, and remove the line when it merges. The detail belongs in that branch's pull request, not here.

| Branch | State |
|---|---|
| `claude/rexius-ai-agnostic-framework-a57a05` | Documentation set, uncommitted, awaiting the owner's review. The same files were copied, uncommitted, into the main checkout on the owner's Mac |
