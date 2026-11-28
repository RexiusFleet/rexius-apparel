# Operations: who owns what, and how the app is run

So that Rexius can keep the app running without depending on one person or one tool. Where the repository doesn't say who owns something, this says **not recorded** rather than guessing. The owner should fill those in.

## Accounts and services

| Service | Used for | Owner on record | Notes |
|---|---|---|---|
| GitHub organisation `RexiusFleet` | The repository and the hosting | Described in the manual as the Rexius company account; moved from a personal account on 2026-10-29 | Who else at Rexius is an owner of the organisation: **not recorded** |
| Supabase project `hibjqcgitqtgmkurghlw` ("AM Projects") | Database, sign-in, files, functions | **Not recorded.** Whether the Supabase organisation and its billing belong to Rexius or to an individual isn't stated | Shared with another Rexius app |
| Anthropic API key (`ANTHROPIC_API_KEY_APPAREL`) | Reading documents | **Not recorded** whose account and who pays | A few cents per document |
| Gmail account for alerts | Sending low-stock emails | A dedicated account made for the app; who holds its password and recovery details is **not recorded** | Changing its password stops the emails (README, Low-stock emails) |
| jsDelivr and cdnjs | Serving three libraries | Public services, no account | |

**Continuity risk.** If any of these is held by one person, the app depends on that person. For each, Rexius should have a second administrator and a record of where the credentials are kept. See [ROADMAP.md](../ROADMAP.md).

## Who does what

From what the app allows. The repository doesn't record job titles or names.

| Job | Done by |
|---|---|
| Hand out apparel and check it out | Any user |
| Receive stock, count, move to overflow | An admin |
| Read packing slips and invoices, set costs | An admin |
| Make the coding report and send it to accounting | An admin |
| Use the coding report to code the invoice | Accounting, outside the app |
| Add and remove users, set their department | An admin |
| Decide what and when to reorder | **Not recorded** |
| Approve a change to a costing or charging rule | The owner, with accounting. No written process |
| Run SQL, deploy functions, push the page | The owner |
| Look after the Supabase project settings and backups | **Not recorded**; shared with the other app |

The app has one admin role, so it can't separate the person who receives stock from the person who changes costs or deletes a transaction. If Rexius wants that separation it is a new requirement.

## Procedures

Each links to the manual's steps. Where there is none, it says so.

| Task | Where |
|---|---|
| Add a user, change a role or department, reset a password, remove access | README, *What admins can do in the app* |
| Add or retire items, colours and sizes; print labels | README, *First-time data entry*, *Colours*, *Side inventory* |
| Add or retire a department | Admin → Departments. Deactivate rather than delete |
| Receive stock from a packing slip | README, *Packing slips and invoices* |
| Set costs from an invoice | Same |
| Count stock and fix a count | README, *Finding and counting items on Inventory* |
| Move stock to and from overflow | README, *Overflow* |
| Make, re-open or re-make a coding report | README, *Invoice coding reports* |
| Run the monthly chargeback report | README, *Set-up fees in the chargeback report* |
| Fix a wrong check out | README, *Check out by department* → Fixing a check out later |
| Alert emails have stopped | README, *Low-stock emails* → If an email doesn't arrive |
| Restore from backup | README, *Backups*. Agree it with whoever runs the other app first |
| Try a feature safely | README, *Test product and test mode* |
| Release a change | [DEPLOYMENT.md](DEPLOYMENT.md) |

**No written procedure exists for:** investigating a stock discrepancy beyond adjusting it; a returned item; closing out a month or year; what to do when the app is down at the rack (paper list, then enter later?); reviewing who has access; handing the app over to a new maintainer.

## If the app stops working

1. **Page won't load or looks broken:** check https://www.githubstatus.com and the last commit on `main`. Revert it if it is the cause ([DEPLOYMENT.md](DEPLOYMENT.md)).
2. **Can sign in but nothing loads, or saves fail:** check Supabase's status page and the project dashboard.
3. **Reading a document fails:** Edge Functions → invoice-extract → Logs. Usually the API key or a file that is too large.
4. **No alert emails:** see the manual.

Nobody is on call, and nothing watches the app.

## Handing over maintenance

A new maintainer needs:

- Write access to the GitHub repository.
- Developer access to the Supabase project (SQL Editor, function deploys, secrets).
- The Supabase CLI, Node, and Python for the sample documents.
- An admin login in the app.
- To read [AGENTS.md](../AGENTS.md), [HANDOFF.md](../HANDOFF.md) and the manual.

They don't need, and shouldn't be given, the Gmail password or the API key values unless they will be rotating them.
