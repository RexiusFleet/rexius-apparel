# Roadmap

**Nothing on this page is an instruction to build.** Each item needs the owner to assign it, and items marked with a stakeholder need that person's answer first. An agent that finds a problem adds it here or reports it; it doesn't fix it unasked.

Last reviewed 2026-11-28.

## Being worked on now

Nothing. See [HANDOFF.md](HANDOFF.md).

## Approved and waiting

- **Protection on `main`** (no force-push, no delete, tests must pass first). Chosen by the owner on 2026-11-28. Waiting for an admin of the GitHub repository to switch it on; the steps are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Decisions needed

"Owner" means the product lead can decide alone. Others need the named part of Rexius.

| # | Question | Who decides | Detail |
|---|---|---|---|
| 1 | Is the charge to a department the chargeback report, the coding report, or both for different purposes? | Accounting | [BILLING-LOGIC](docs/BILLING-LOGIC.md) |
| 2 | Should check outs made at $0.00, before a cost is known, be repriced or blocked? | Accounting | Same |
| 3 | Is sending the leftover balance to department 10 right when it is large? | Accounting | Same |
| 4 | Who bears freight and tax? | Accounting | Same |
| 5 | How should a coded check out be corrected: re-make the report, or a correcting entry on the next one? | Accounting | Same |
| 6 | What happens with a returned or exchanged item, and is the department credited? | Operations, accounting | [INVENTORY](docs/INVENTORY.md) |
| 7 | Should a check out be blocked when it would take stock below zero? | Operations | Same |
| 8 | Should undo keep a record instead of deleting? | Owner, accounting | Same |
| 9 | Should department codes be locked once used on a saved report? | Owner | [BILLING-LOGIC](docs/BILLING-LOGIC.md) |
| 10 | Is two-step sign-in or a company-email rule required? | IT | [SECURITY-PRIVACY](docs/SECURITY-PRIVACY.md) |
| 11 | Should checkout users be unable to read costs at the database, not just on screen? | Owner | Same |
| 12 | Should admin duties be split (stock, costs, users)? | Management | Same |
| 13 | Should this app keep sharing a Supabase project with another app? | IT, owner | Same |
| 14 | Who at Rexius owns and can recover the Supabase, Anthropic and Gmail accounts? | Management, IT | [OPERATIONS](docs/OPERATIONS.md) |
| 15 | Is reading vendor documents with the Claude API approved, and which AI coding tools are approved for this repository? | IT, management | Same |
| 16 | How long must check out and charge records be kept? | Accounting | [SECURITY-PRIVACY](docs/SECURITY-PRIVACY.md) |
| 17 | A possibly real vendor example was replaced in the files on 2026-11-28 but is still in the git history. Does that matter enough to rewrite history? | Owner, IT | Same |
| 18 | Should the repository stay public? | Owner, IT | [DEPLOYMENT](docs/DEPLOYMENT.md) |
| 19 | When the oldest waiting check out is bigger than an invoice, nothing behind it is taken either and the whole invoice goes to department 10. Should smaller, newer check outs be allowed past it? | Accounting | [BILLING-LOGIC](docs/BILLING-LOGIC.md) 12 |
| 20 | An apparel admin can reset the password of a login the other app also uses, and can attach any existing login in the project by email. Is that acceptable while the project is shared? | IT, owner | [SECURITY-PRIVACY](docs/SECURITY-PRIVACY.md) |
| 21 | The manual names a personal GitHub account and gives an example Gmail address for the alert account. Are either real details that should come out of a public file? | Owner | README, *Repository* and *Low-stock emails* |
| 22 | Which connectors may an AI tool's account have attached while it works on Rexius code (Google Drive, email, forms or a database, for example)? Claude Code's are switched off in this repository; other tools' are not. | IT, management | [AGENTS](AGENTS.md), *Boundaries*; goes with decision 15 |
| 23 | Should the protection on `main` also require the owner's review when the instruction files change (code-owner review)? `.github/CODEOWNERS` only requests it today. | Owner, repository admin | [DEPLOYMENT](docs/DEPLOYMENT.md) |

## Proposed, not approved

### For people using the app

- A return or exchange action (after decision 6).
- A guard against a check out being saved twice when the reply is lost.
- Say so when a remembered vendor match fails to save; today the screen shows success.
- Keep a record of what a check out said before it was edited (INVENTORY 4).
- Show the colour on coding reports.
- A change-your-own-password screen.
- A screen for receives and adjustments older than the newest 60.
- Annual apparel programme: allowances per person and a balance check at check out (README, *Later*). The `items.program` column was added for it.

### For accounting

- Freeze names and codes on a saved coding report (after decision 9).
- A record of deleted and re-made reports (after decision 5).
- Log cost changes made on Receive and in Admin → Items, as invoice changes already are.
- One made-up set of figures with hand-worked answers, run as a saved test ([TESTING](docs/TESTING.md)).
- Load the chargeback report in pages, so a long date range can't come back short ([BILLING-LOGIC](docs/BILLING-LOGIC.md) 13).
- Round an exact half cent up when repeated invoice lines are combined (10.01 and 10.02 now give 10.01).
- Make exported CSV cells that start with `=`, `+`, `-` or `@` safe to open in Excel.

### For safety and reliability

- Enforce the saved-report lock in the database.
- A stand-alone demo copy of the page on made-up data, so agents and reviewers never need the live project.
- Rehearse a restore from backup into a new project.
- Limit how often `low-stock-alert` can be called.
- Keep test and real check outs apart in the database, not only in the page (BILLING-LOGIC 14).
- Refuse a negative invoice total, and a packing slip receive on a document already used as an invoice (BILLING-LOGIC 15).
- Stop `low-stock-alert` and `invoice-extract` returning internal error text to callers who aren't admins.

### For developers

- Saved tests for the page's own arithmetic (chargeback report, invoice line combining).
- Remove the need to keep two copies of the matching keys.
- Tidy `sql_history/`.
- Saved tests for: a check out refused without a department, a packing slip with one bad line saving nothing, a count going below zero, and the hold-up in decision 19.

## Blocked

Nothing is blocked on a technical problem. Everything under *Proposed* for accounting waits on the decisions above.
