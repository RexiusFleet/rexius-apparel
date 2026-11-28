# Data model

The `apparel` schema as the SQL files build it, as of 2026-11-28. The source of truth is `sql_history/apparel_schema_public.sql` followed by every file in `supabase/migrations/` in date order; `testing/sql/harness.mjs` builds exactly that. The live database wasn't inspected for this document.

For a table's latest definition, search the migrations from newest to oldest: later files replace earlier functions and views.

## Tables

| Table | One row is | Key columns | Notes |
|---|---|---|---|
| `items` | A product in one colour and size | `sku` (unique), `name`, `category`, `color`, `size`, `unit_cost numeric(10,2)` default 0, `reorder_threshold` (integer, may be null), `side`, `overflow_location`, `program`, `active`, `is_test` | `program` is unused |
| `departments` | A department that can be charged | `name` (unique), `code` (unique, optional), `active`, `is_test` | Code `10` has a special meaning in the page |
| `app_users` | A person allowed into the app | `user_id` (the Supabase login), `display_name`, `role` (`checkout` or `admin`), `active`, `department_id` | Deleting the login deletes the row |
| `transactions` | One stock change | `type`, `item_id`, `qty_change`, `unit_cost`, `department_id`, `performed_by`, `entered_by`, `notes`, `created_at`, `invoice_id`, `report_id` | See below |
| `invoices` | One vendor document of any kind | `doc_type` (`packing_slip`, `invoice`, `other`), `vendor`, `invoice_no`, `order_no`, `invoice_date`, `total`, `setup_fees`, `file_path` (unique), `processed_at`, `processed_by`, `uploaded_by`, `is_test` | The page calls these Documents |
| `cost_updates` | One cost change made by an invoice | `invoice_id`, `item_id`, `qty`, `invoice_price`, `decoration numeric(10,3)`, `old_cost`, `new_cost`, `description`, `created_by` | Insert and delete only |
| `coding_reports` | The saved coding of one invoice | `invoice_id` (unique), `invoice_total`, `setup_fees`, `charges_total`, `gap`, `stock_up`, `carried_count`, `carried_total`, `is_test`, `created_by` | Insert and delete only |
| `vendor_aliases` | A remembered match from a vendor's line to an item | `vendor_key` + `alias_key` (unique together), `item_id`, `color`, `size`, `design`, `uses` | |
| `overflow_moves` | One move between rack and overflow | `item_id`, `qty` (+ into overflow), `note`, `moved_by` | Written only by `move_overflow()` and one trigger |
| `low_stock_alerts` | One alert email queued or sent | `item_id`, `on_hand`, `reorder_threshold`, `kind` (`low`, `refill`), `overflow`, `status`, `attempts`, `sent_to`, `error`, `is_test` | Queue and history in one |

Not in the schema: employees (deleted 2026-11-18), purchase orders, billing periods, returns, an audit log of deletions, stored stock balances.

## Views

- `inventory_all`: every item with `on_hand` (sum of its transactions) and `low_stock`. Runs as its owner; nobody can read it directly.
- `inventory`: what the page reads. `inventory_all` plus `overflow`, `on_rack`, `refill`, `overflow_location`, `side`, and it returns rows only to active app users.

## `transactions` in detail

| Rule | How it is held |
|---|---|
| `type` is `checkout`, `receive` or `adjust` | Check constraint |
| Sign of `qty_change` matches the type | Check constraint `qty_sign` |
| A check out has a department | Check constraint `checkout_needs_dept` |
| The item, department, document and report exist | Foreign keys |
| A check out by a signed-in person gets the item's current cost, the current time, and no report or document | Trigger `tx_cost_handling` |
| A receive with a cost sets the item's cost | Trigger `tx_cost_handling` |
| `entered_by` is the login that inserted the row and never changes | Trigger `tx_entered_by` |
| A stock change that crosses a reorder point queues an alert and trims overflow | Trigger `queue_low_stock_alerts` |
| Rows added in the SQL Editor (no login) keep the cost and date given | By design, for one-off corrections |

Not held by the database: that stock stays at or above zero; that a row on a saved report can't be changed or deleted; that a request isn't a repeat of the last one.

## What happens on delete

| Deleting | Effect |
|---|---|
| An item or department with transactions | Refused |
| An item without transactions | Its cost updates, vendor matches, overflow moves and alerts go with it |
| A department | Users who had it lose their department setting |
| A document (`invoices` row) | Its coding report is deleted; its check outs are freed (`report_id` cleared); receives keep their stock but lose the link; cost updates stay without the link. The page also deletes the file. |
| A coding report | Its check outs are freed |
| A login with transactions | Refused |
| A transaction | Gone. Nothing records it. |

## Functions

| Function | Does | Who may call |
|---|---|---|
| `is_member()`, `is_admin()`, `my_role()` | Who is asking | Signed-in users |
| `receive_packing_slip(document, header, lines)` | Adds one receive per line and marks the slip processed, all or nothing | Admins |
| `apply_invoice_costs(document, header, lines)` | Sets item costs, logs them, marks the invoice processed, all or nothing | Admins |
| `coding_report(invoice, save)` | Previews or saves a coding report | Admins |
| `move_overflow(item, qty, location, note)` | Records an overflow move, refusing more than is there | Admins |
| `claim_low_stock_alerts()` | Hands due alerts to the email function | Service role |
| `auth_user_id_by_email()`, `admin_list_users()` | Helpers for `admin-users` | Service role |

## Money and time

- Money is `numeric(10,2)`, exact. The coding report does its arithmetic in the database. The chargeback report multiplies and adds in the browser.
- Every timestamp is `timestamptz` (stored in UTC). `invoices.invoice_date` is a plain date. The page shows times in the device's own time zone, and the chargeback report's date range uses it too.

## Rules worth a saved test

Covered today (see [TESTING.md](TESTING.md)): permissions per role, check out cost from the database, packing slip versus invoice, alert queuing, overflow, coding report totals and no double claiming, re-running SQL files.

Not covered: delete effects in the table above, stock below zero, department code changes on saved reports, the chargeback report's sums (they are in the page).
