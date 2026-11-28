# Business rules

The rules the app carries out, in business terms, with where each is enforced and how settled it is. Stock detail is in [INVENTORY.md](INVENTORY.md), money in [BILLING-LOGIC.md](BILLING-LOGIC.md), screens in [README.md](../README.md).

**Status words.** *Owner-approved*: the owner asked for it and it is built and in the manual. *Needs a decision*: built one way, but nobody has confirmed it is the policy, or it isn't built at all. No rule here has a written sign-off from accounting or operations in the repository; where that matters it says so.

**Enforced by.** *Database*: a constraint, policy, trigger or function, so it holds whatever sends the request. *Page*: only `index.html` checks it. *People*: nothing in the app.

## Separate events stay separate

| These are different things | In the app |
|---|---|
| Ordering and receiving | Ordering isn't recorded. Receiving is. |
| Receiving and knowing the cost | Packing slip adds stock; invoice sets cost. |
| Receiving and issuing | Receive and check out are different transactions. |
| Getting an invoice and charging a department | Charges come from check outs. The invoice only sets cost and is the occasion for a coding report. |
| Paying an invoice | Not recorded. |
| Moving stock to overflow and changing stock | Overflow moves never change on hand. |
| Fixing a record and keeping its history | **Not separate today:** Undo deletes, Edit overwrites. |

## Products

| Rule | Enforced by | Status |
|---|---|---|
| Each product, colour and size is its own item with a unique SKU. | Database (unique SKU) | Owner-approved |
| Items with the same name are one product in pickers. | Page | Owner-approved |
| Categories and sizes are free text; there is no fixed list. | – | Owner-approved |
| An item with history can't be deleted, only deactivated. | Database | Owner-approved |
| *Side inventory* items are listed apart and change nothing else. | Page | Owner-approved |
| The `program` column on items (`highvis`) is unused; it is reserved for a possible annual apparel programme. | – | Proposed only |

## Departments

| Rule | Enforced by | Status |
|---|---|---|
| Every check out is charged to exactly one department. | Database | Owner-approved |
| Department names and codes are unique. | Database | Owner-approved |
| The department with code `10` receives set-up fees and coding-report balances. | Page (the code is a constant in `index.html`) | Owner-approved |
| A department with history can't be deleted, only deactivated. | Database | Owner-approved |
| A department's name and code can be edited at any time. | – | Needs a decision: editing a code regroups saved coding reports |

## People

| Rule | Enforced by | Status |
|---|---|---|
| There are no employee records. A check out records the department, who it is recorded for and who entered it, not who wears the item. | Database | Owner-approved (2026-11-18) |
| Each user has one own department, which check out fills in. | Page fills it in; any department may be chosen | Owner-approved |
| A user changing department doesn't change their earlier check outs. | Database (department is on the row) | Owner-approved |
| A user who leaves is deactivated, not deleted. Their check outs stay under their name. | Database | Owner-approved |

## Check out (issuing)

| Rule | Enforced by | Status |
|---|---|---|
| Any active user may check out, as themselves. | Database | Owner-approved |
| Only admins may record a check out for someone else; who entered it is always kept. | Database | Owner-approved |
| The charge is quantity × the item's cost at that moment. | Database | Owner-approved |
| No limit on quantity per person, per department or per year. | – | No allowance rule exists. An allowance is a proposal only (README, Later) |
| Checking out more than is on hand is allowed, with a warning. | Page warns | Needs a decision |
| Checkout users don't see costs. | Page | Needs a decision: the database still lets them read item costs |

## Buying, receiving and stock levels

| Rule | Enforced by | Status |
|---|---|---|
| Only admins receive, adjust and move stock. | Database | Owner-approved |
| A packing slip's handwritten count beats the printed one. | AI reading, then admin review | Owner-approved |
| Nothing read from a document is saved until an admin confirms the review. | Page and function (the reader writes nothing) | Owner-approved |
| Receiving the same vendor order number twice gets a warning. | Page | Owner-approved |
| Admins are emailed when an item reaches its reorder point. | Database | Owner-approved |
| When and how much to reorder. | People | Not recorded anywhere |
| Counting stock: how often, by whom. | People | Not recorded anywhere |
| Damaged, lost or obsolete stock is adjusted down with a reason, charged to nobody. | Reason is optional | Needs a decision |
| Returns and exchanges. | No action exists | Needs a decision |

## Costs and charges

Summarised here; the full rules and their open questions are in [BILLING-LOGIC.md](BILLING-LOGIC.md).

| Rule | Enforced by | Status |
|---|---|---|
| Item cost = garment price + share of logo charges. | Function and admin review | Owner-approved |
| Set-up fees go to department 10, never into item cost. | Database stores them apart; page reports them | Owner-approved |
| Freight and tax are never in item cost. | Page and reader | Owner-approved; who bears them is undecided |
| Each invoice is coded with the check outs since the last one, oldest first; the rest is Stock Up. | Database | Owner-approved, built for accounting; no written sign-off in the repository |
| A check out is on one coding report only. | Database | Owner-approved |
| There are no billing periods. A coding report is made per invoice, when an admin chooses. | – | Owner-approved |
| Fixing a coded check out means deleting the report and making it again. | Page | Needs a decision |

## Test data

| Rule | Enforced by | Status |
|---|---|---|
| Test items, departments and documents never appear in real screens or reports. | Page for screens; database for coding reports and alert emails | Owner-approved |
| Whether a record is test is fixed when it is created. | Page | Owner-approved |
