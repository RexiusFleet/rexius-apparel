# Deployment, rollback and recovery

How changes reach the live app, and how to get back from a bad one. The step-by-step commands for each feature are in [README.md](../README.md). **Every step here changes the live app** and is run by the owner, never by an agent on its own.

## What is live, and from where

| Part | Goes live when | Who can |
|---|---|---|
| Page (`index.html`, `assets/`, `testing/` samples) | A commit reaches `main` on GitHub. Pages publishes within a minute or two. | Anyone who can push to the repository |
| Database changes | The SQL file is pasted into Supabase's SQL Editor and run | Anyone with SQL access to the Supabase project |
| Edge Functions | `supabase functions deploy <name> --no-verify-jwt` | Anyone signed in to the Supabase CLI with access to the project |
| Secrets | `supabase secrets set NAME=value` | Same |

- **Repository:** `RexiusFleet/rexius-apparel` on GitHub, public. `main` is the only production branch.
- **No build.** GitHub runs the saved tests on every push (the **Tests** job, `.github/workflows/tests.yml`), but that job only reports: it doesn't publish anything and, until the protection below is switched on, it doesn't stop a push going live. Run the saved tests yourself first ([TESTING.md](TESTING.md)).
- **Order for a feature that needs all three:** SQL, then the function, then the page. Each README section gives its own order.

## Which commands touch what

| Command or action | Touches |
|---|---|
| `node …test.ts`, `node testing/sql/run.test.mjs`, `python3 testing/make_test_documents.py` | Your computer only |
| Opening `index.html` from a file and signing in | **The live database** |
| Test mode in the app | The live database, test records only |
| `git commit` | Your computer only (and stamps the page version) |
| `git push` to `main` | **Releases the page** |
| Running a SQL file in the SQL Editor | **The live database**, possibly its data |
| `supabase functions deploy`, `supabase secrets set` | **The live functions** |
| Reading a document in the app | The Claude API, a few cents each |
| Supabase → Database → Backups → Restore | **The whole shared project, both apps** |

## What everyone on the internet can see

The repository is public, and Pages serves the whole repository root, not a build folder. So the page's code, every SQL file, the function code, the tests and all documentation are downloadable by anyone, at the repository and under the app's address.

- That is by design for the page and the anon key (README, Outside libraries).
- No secret is in the repository. Function secrets live in Supabase.
- No development-only code needs stripping: Test mode is admin-only and enforced on real data paths.
- It does mean documents, tests and examples must never contain real figures or names.

A private repository wouldn't change what Pages serves, and Pages on a private repository needs a paid GitHub plan.

## What is enforced, and what is only written down

| Safeguard | Status |
|---|---|
| "Push only when the owner says so" | Written in AGENTS.md. **Not enforced**, and protection wouldn't enforce it: anyone who can push can still push |
| Tests before release | The **Tests** job runs on every push and shows a tick or a cross on the commit. **Not yet enforced:** no protection was on `main` when checked on 2026-11-28. See below |
| No force-push to `main`, and `main` can't be deleted | **Not yet enforced.** See below |
| An AI tool doesn't run `supabase db push`, `db pull` or `config push`, force-push, or read `.env` | Enforced for Claude Code only, by `.claude/settings.json` (since 2026-11-29); it also asks before a deploy, a secret, a push or a merge. A guard against accidents, not a lock. **Not enforced** for other tools |
| The instruction files change only with the owner's review | `.github/CODEOWNERS` requests the review. **Not enforced** unless code-owner review is added to the protection below |
| Version stamp on the page | Enforced by a git hook, but only on a clone where `git config core.hooksPath .githooks` was run |
| Libraries can't be swapped | Enforced by the browser (`integrity` fingerprints) |
| SQL files safe to re-run | Checked by saved tests for the newest files; old ones mostly fail harmlessly, one does not (README, Tests) |
| A destructive SQL file can't be run by mistake | **Not enforced.** The SQL Editor runs whatever is pasted |
| Only admins change data | Enforced by the database |

## Protection on `main`

The owner chose this on 2026-11-28. It has to be switched on by an admin of the repository on GitHub (Settings → Rules → Rulesets); it wasn't on when this was written. When it is on, update the table above.

- Nobody can force-push to `main` or delete it.
- GitHub refuses a change to `main` unless the **Tests** job has passed for that exact commit.

What that changes for a release:

1. Commit on a work branch and push **that branch**.
2. Wait for the green tick beside the commit on GitHub (about a minute).
3. Push the same commit to `main`. Pages publishes as before.

A red cross means a test failed: open the run from the cross to see which one, fix it, and push the branch again.

The tests cover the database rules, the invoice spread and the alert wording. They don't open the page, so a green tick doesn't mean `index.html` works.

## Getting back from a bad change

| What went wrong | How to get back | What it does not undo |
|---|---|---|
| A bad page | `git revert` the commit and push. Open apps pick up the fix within about five minutes. | Anything people saved while the bad page was live |
| A bad Edge Function | Check out the earlier version of its folder and deploy again | Emails already sent; costs already applied |
| A bad SQL change to a function or view | Run the earlier file that defined it (check first that it is safe to re-run), or write a new file that puts it back | Data the bad version wrote |
| A SQL change that altered or deleted data | Restore from backup, or copy rows back from *Restore to new project* | See Backups |
| Wrong data entered through the app | Undo, Edit, Adjust, delete the coding report | See [BILLING-LOGIC.md](BILLING-LOGIC.md), Corrections |

Reverting the page never reverts the database. A page older than the database it talks to may fail; that is why SQL goes first and why migrations only add.

**None of these has been rehearsed.** No restore from backup has been tried.

## Backups

In README, Backups. In short: Supabase takes a daily backup of the whole shared project and keeps about a week (seven were listed on 2026-11-27). A restore loses up to a day, rolls the other app back too, and doesn't cover the scanned documents in Storage.

## If the app moves

A new GitHub address means updating `ALLOWED_ORIGINS` in the functions and the `APPAREL_APP_URL` secret. A new Supabase project means the address and key in `index.html`, the function address in the alert SQL, and every secret. README, *Where it lives* and *Low-stock emails*, has the detail.
