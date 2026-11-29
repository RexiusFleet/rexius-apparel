# Testing

How changes are checked without touching live data. Commands are in [AGENTS.md](../AGENTS.md) and [README.md](../README.md) (Tests).

## What exists

| Place | Exists? | Notes |
|---|---|---|
| Saved tests on a developer's computer | Yes | Three test files, below. None touches Supabase |
| Test mode inside the live app | Yes | Test items, departments and documents, kept apart by an `is_test` flag. **It runs on the live database**, beside real data |
| A separate development or staging database | **No** | |
| A copy of the page that runs on made-up data without Supabase | **No** | |
| Automatic checks on push (CI) | Yes, since 2026-11-28 | The **Tests** job on GitHub runs the three test files on every push and pull request. It doesn't touch Supabase. Whether a failure blocks `main` depends on the protection in [DEPLOYMENT.md](DEPLOYMENT.md) |
| Automated browser tests | **No** | |
| Linting, type checks, a build | No. There is no build step | |

So the page itself can only be tried against the live project, in Test mode, by an admin. An agent can open `index.html` from a file to look at layout, but must block network requests before pressing anything that saves. A stand-alone demo copy is on the [ROADMAP.md](../ROADMAP.md).

## The saved tests

| Command | Covers |
|---|---|
| `node supabase/functions/invoice-extract/spread.test.ts` | Spreading logo charges, set-up fees kept apart, vendor and size matching keys |
| `node supabase/functions/low-stock-alert/message.test.ts` | Grouping and wording of alert emails |
| `node testing/sql/run.test.mjs` | The database rules, in an in-memory Postgres built from every SQL file |

The SQL tests check: every table has row-level security; what checkout users, admins, inactive users and strangers can do; check out cost and time set by the database; packing slip versus invoice; alert queuing; overflow; coding reports (fill, Stock Up, carry-over, balance, preview, delete, test separation); and what happens when SQL files are run again.

A new SQL file is picked up by being in `supabase/migrations/`. A file that breaks the build fails every test. One-off data fixes are skipped; the list is at the top of `harness.mjs`.

## Rules for test data

- Made-up names, vendors, prices and departments only. Never copy a real invoice, real charges or real people into a test, a sample document or a screenshot.
- Tests never send a request to the Supabase project.
- The sample documents (`testing/*.pdf`) are from a made-up vendor and are public, like everything else here.

## Scenarios

"Expected" is given only where a rule is settled. "Undecided" means the behaviour today is described in [INVENTORY.md](INVENTORY.md) or [BILLING-LOGIC.md](BILLING-LOGIC.md) but nobody has confirmed it is the policy, so no test should assert it yet.

| # | Scenario | Expected | Saved test? |
|---|---|---|---|
| 1 | Receive more of an existing item | Stock up by that amount; cost unchanged unless a cost was given | Yes |
| 2 | Check out one item | Stock down; charged at the item's current cost to the chosen department | Yes |
| 3 | Check out several items at once | All saved or none | Not directly |
| 4 | Check out more than is on hand | Undecided (today: allowed with a warning) | No |
| 5 | Two people check out the last one | Undecided (today: both succeed) | No |
| 6 | The same check out sent twice | Undecided (today: recorded twice) | No |
| 7 | Signal lost during a check out | Undecided | No |
| 8 | A returned or exchanged item | Undecided; no action exists | No |
| 9 | A count that disagrees with the shelf | An adjustment for the difference; costs and reports unchanged | Partly |
| 10 | An item's cost changes | Earlier check outs keep their cost; later ones use the new one | Yes |
| 11 | A user moves department | Earlier check outs keep their department | No |
| 12 | Chargeback report for a date range | Sum of check outs in range by department, plus set-up fees under department 10 | No (the sums are in the page) |
| 13 | Saving a coding report twice | The second returns the first; nothing is claimed twice | Yes |
| 14 | A check out right at midnight on a report's end date | Undecided (today: depends on the device's time zone) | No |
| 15 | Fixing a check out already on a saved report | Undecided (today: delete the report first) | Partly (delete frees check outs) |
| 16 | An invoice covering several orders | Logo charges spread per section; repeated items averaged by quantity | Yes (spread) |
| 17 | Rounding | Stored amounts exact to the cent; coding report lines add to the invoice total | Yes for the coding report |
| 18 | Opening an old coding report after an item or department was renamed | Amounts unchanged. Undecided whether names and codes should also be frozen | No |
| 19 | A checkout user tries to change a cost or a report | Refused by the database | Yes |
| 20 | A login from the other app tries to read apparel data | Sees nothing, can do nothing | Yes |
| 21 | Packing slip read | Stock added, cost untouched | Yes |
| 22 | Invoice read | Cost set, no stock added, set-up fees kept apart | Yes |
| 23 | Stock crosses the reorder point | One alert, once | Yes |
| 24 | Test items checked out | Never on a real invoice's coding report | Yes |

## A fixed set of figures (proposed)

Not built. A small made-up data set with hand-worked answers would catch any change to money outcomes: a few items with different costs, a cost change part-way, three departments, two invoices with set-up fees, a check out that carries over, and the expected stock, charges per department, Stock Up and balance. The coding report tests already work this way for single cases; this would add one end-to-end story, and a matching check for the chargeback report once its arithmetic can be run outside the page.

## Reporting results

Say which commands you ran and what they printed. Say which you couldn't run and why. Don't describe a check as passed unless you ran it.
