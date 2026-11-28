# Decision notes

Short dated notes on why something was decided, for the question "why is it like this?" a year from now.

## When to write one

When a decision changes a business rule, a costing or charging rule, who can do what, or the shape of the system, and the reason wouldn't be obvious from the code. Not for routine features.

## How

One file per decision: `notes/YYYY-MM-DD-short-title.md`.

```markdown
# Title

**Date:** YYYY-MM-DD
**Decided by:** role, not a private detail (e.g. "the owner, after asking accounting")
**Status:** decided | superseded by <file> | open

## What was decided
## Why
## What else was considered
## What was left for later
```

Keep it to the decision and its reasons. **This folder is public.** No real names of staff, no real invoice figures or charges, no copied emails or chat.

## Decisions made before this folder existed

Their reasoning is in the header comment of the SQL file and the matching section of the manual.

| Date | Decision | Where the reasoning is |
|---|---|---|
| 2026-10-27 | Own `apparel` schema in the shared project; user management through an Edge Function | `20261027170000_move_to_apparel_schema.sql`; README, *User management* |
| 2026-11-02 | Test records flagged and kept apart, on the live database | `20261102120000_test_product.sql`; README, *Test product and test mode* |
| 2026-11-04 | Packing slips add stock, invoices set cost, set-up fees to department 10 | `20261104120000_packing_slips_and_invoice_costs.sql` |
| 2026-11-10 | One coding report per invoice; oldest check outs first; Stock Up and carry-over | `20261110120000_invoice_coding_reports.sql` |
| 2026-11-18 | Check out by department; employees removed | `20261118120000_checkout_by_department.sql`, `20261118150000_drop_employees.sql` |
| 2026-11-18 | Checkout users read only their own check outs | `20261118220000_checkout_users_own_activity.sql` |
| 2026-11-23 | Overflow as a second number, not a second location in transactions | `20261123120000_overflow.sql` |
| 2026-11-24 | A blank reorder point means order as needed | `20261124120000_side_inventory.sql` |
| 2026-11-27 | The database, not the page, sets a check out's cost and time | `20261127120000_checkout_cost_from_database.sql` |
| 2026-11-28 | `AGENTS.md` is the one set of shared instructions; tool files only point to it | [AGENTS.md](../AGENTS.md) |
