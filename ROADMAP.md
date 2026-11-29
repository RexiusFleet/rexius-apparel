# Roadmap

**Nothing on this page is an instruction to build.** Each item needs the owner to assign it, and items marked with a stakeholder need that person's answer first. An agent that finds a problem adds it here or reports it; it doesn't fix it unasked.

Last reviewed 2026-11-28.

## Being worked on now

- The shared documentation set (this file and its neighbours). See [HANDOFF.md](HANDOFF.md).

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

## Proposed, not approved

### For people using the app

- A return or exchange action (after decision 6).
- A guard against a check out being saved twice when the reply is lost.
- A change-your-own-password screen.
- A screen for receives and adjustments older than the newest 60.
- Annual apparel programme: allowances per person and a balance check at check out (README, *Later*). The `items.program` column was added for it.

### For accounting

- Freeze names and codes on a saved coding report (after decision 9).
- A record of deleted and re-made reports (after decision 5).
- Log cost changes made on Receive and in Admin → Items, as invoice changes already are.
- One made-up set of figures with hand-worked answers, run as a saved test ([TESTING](docs/TESTING.md)).

### For safety and reliability

- Enforce the saved-report lock in the database.
- A stand-alone demo copy of the page on made-up data, so agents and reviewers never need the live project.
- Rehearse a restore from backup into a new project.
- Limit how often `low-stock-alert` can be called.

### For developers

- Saved tests for the page's own arithmetic (chargeback report, invoice line combining).
- Remove the need to keep two copies of the matching keys.
- Tidy `sql_history/`.

## Blocked

Nothing is blocked on a technical problem. Everything under *Proposed* for accounting waits on the decisions above.
