# Billing logic: costs, department charges and coding reports

Describes what the code does as of 2026-11-28, checked against the SQL files and `index.html`. Read this before changing anything that touches cost, a charge or a report. Every figure in the examples is made up.

**Standing of these rules.** They were built to the owner's description of what accounting wants, and the manual says the coding report goes to accounting with each invoice. No written sign-off from accounting is in the repository. Treat them as the working rules, and treat any change as needing the owner's approval and, for anything accounting would notice, accounting's.

## The chain, and what each step does

| Event | In the app | Stock | Item cost | Department charge |
|---|---|---|---|---|
| Rexius orders from a vendor | Nothing. Not recorded. | – | – | – |
| The box arrives | Packing slip read, or *Receive one item* | Up | Unchanged (unless a cost is typed on *Receive one item*) | – |
| The vendor's invoice arrives | Invoice read | Unchanged | Set, for the items on it | – |
| Someone takes an item | Check out | Down | – | Created: quantity × the item's cost at that moment, to the department on the line |
| The invoice is coded | Coding report saved | – | – | Existing check outs are put on that invoice's report |
| The invoice is paid | Nothing. Not recorded. | – | – | – |

A vendor invoice and a coding report are separate records: one coding report per invoice at most (`coding_reports.invoice_id` is unique), and an invoice can exist with none.

## Cost

- **Each item has one current cost**, `items.unit_cost`. There are no cost layers: the app doesn't know which purchase a given shirt came from. No FIFO and no running average.
- **What sets it:**
  1. Reading an invoice (`apparel.apply_invoice_costs`): garment price per piece, plus the item's share of logo charges when the box is ticked. Logged in `apparel.cost_updates` with old and new cost.
  2. *Receive one item* with a cost typed in (the `tx_cost_handling` trigger). Not logged in `cost_updates`.
  3. Admin → Items → Edit. Not logged.
- **Logo charges** are spread equally per piece, over the whole invoice or over each order's own pieces when the invoice is in sections (`spread.ts`). An item billed on more than one line gets the quantity-weighted average of those lines.
- **Never in item cost:** set-up fees (to department 10), freight and tax (listed in the review, charged to nobody by the app).
- **A check out's cost is fixed when it is recorded.** The database copies the item's cost onto the row, whatever the request sends (`apparel.tx_cost_handling`, since 2026-11-27). Later cost changes don't touch it.
- **Cost not known yet.** A new item's cost is $0.00 until something sets it. A check out made before then is charged at $0.00 and stays that way. Nothing reprices it when the invoice arrives.
- **Money** is stored as `numeric(10,2)`: exact dollars and cents. Per-piece logo share is kept to three decimals in `cost_updates.decoration`; the resulting cost is rounded to cents.

## Which department

- The department is saved on the check out row (`transactions.department_id`, required by the database for a check out).
- It starts as the user's own department and can be changed per line.
- Changing a user's department later doesn't change their earlier check outs.
- An admin can change a check out's department afterwards with Edit. The page refuses once it is on a saved coding report.

## Two reports, two purposes

### 1. Chargeback report (Reports tab)

- Every check out in a date range, grouped by department: quantity × the saved cost.
- Plus each invoice's set-up fees, under the department with code `10`, dated by invoice date (or upload date when the invoice has none).
- **Worked out fresh each time** from the transactions. Nothing is saved, and nothing is marked as billed. Running it twice, or for overlapping ranges, counts the same check outs again.
- The date range uses **the clock of the device running it**: midnight to midnight local time.
- The sums are done in the browser. Each line is exact; totals are shown to the cent.

### 2. Invoice coding report (Admin → Documents → Report)

Worked out by `apparel.coding_report(invoice, save)`.

1. Set-up fees (never more than the invoice total) go to department 10.
2. Check outs not yet on any report are taken **oldest first, whole check outs only**, until the next one wouldn't fit in what's left of the invoice total.
3. If they all fit, the remainder is **Stock Up**.
4. If some don't fit, they **carry over** to the next invoice, and the balance left under the last one that fit goes to department 10.
5. Saving stamps each included check out with the report (`transactions.report_id`).

Made-up example: an invoice for $500.00 with $40.00 of set-up fees, and three waiting check outs.

| Check out (oldest first) | Department | Amount | Running total | Fits in $460.00? |
|---|---|---|---|---|
| A | 20 | $120.00 | $120.00 | Yes |
| B | 30 | $200.00 | $320.00 | Yes |
| C | 20 | $180.00 | $500.00 | No, carried over |

Coded as: department 20 $120.00, department 30 $200.00, department 10 $180.00 ($40.00 set-up + $140.00 balance). Total $500.00. C waits for the next invoice. Had C not existed, the $140.00 would be Stock Up.

What this guarantees:

- **The lines add up to the invoice total**, always.
- **No check out is on two reports.** A saved report is stored once per invoice, saving takes a lock so two can't run at once, and only check outs with no report are picked.
- **Saving twice does nothing new.** Once saved, the function returns the saved report.
- **A preview changes nothing.**
- **The first report ever saved takes every check out to date.**
- Test invoices take only test items' check outs, and real ones never do.

What is stored and what is looked up again:

- Stored on the report: invoice total, set-up fees, charges total, balance, Stock Up, carried count and total.
- Stored on each check out: quantity, cost, department, time.
- **Looked up when the report is opened:** item name, size, SKU, department code and name, and the user's name. So renaming an item or a user, or **changing a department's code**, changes how an already-saved report reads and groups, though not its amounts.

## Corrections

| To fix | Today |
|---|---|
| A check out not yet on a report | Edit (person, department, notes) or Undo (deletes it) |
| A check out on a saved report | Delete the report, fix, make the report again. The new report takes whatever is waiting at that moment, so it may not match the old one. |
| A wrong cost on an item | Edit the item, or read the invoice again. Earlier check outs keep the old cost. |
| A wrong invoice total or set-up fee | Admin → Documents → Edit. A saved report keeps the figures it was saved with. |
| An invoice deleted | Its report is deleted with it and its check outs are freed. |

There are no reversing entries, no credit to a department, and no log of deleted or re-made reports.

## Open questions and risks

For the owner, and accounting where marked. None of these is decided here.

1. **Which report is the charge?** The chargeback report and the coding report both show department amounts, and both include set-up fees. If accounting used both, charges would be counted twice. (Accounting)
2. **Check outs at $0.00** before an invoice sets the cost are never repriced. (Accounting)
3. **The balance sent to department 10** can be nearly as large as the first check out that didn't fit, as in the example. Is that what accounting expects? (Accounting)
4. **Charges are at the latest invoice price, not what those pieces cost.** Over time the charges won't equal the invoices; Stock Up and the department 10 balance absorb the difference invoice by invoice. Nothing reconciles Stock Up against stock actually on the shelf. (Accounting)
5. **Freight and tax** are charged to nobody by the app. (Accounting)
6. **Returns** have no credit path. See [INVENTORY.md](INVENTORY.md).
7. **Deleting and re-making a report** is the only correction, leaves no trace, and can change which check outs are on which invoice. (Accounting)
8. **Costs typed on Receive or in Admin → Items aren't logged** in `cost_updates`.
9. **The report lock is in the page only.** An admin's direct request could change or delete a check out on a saved report, or its cost.
10. **Chargeback date ranges depend on the device's time zone.**
11. **A department's code can be edited**, which regroups saved coding reports.
12. **One large check out can hold up every check out behind it.** Check outs are taken oldest first and stop at the first that doesn't fit. If the oldest one waiting is bigger than the invoice, none are taken, the whole invoice goes to department 10, and the same happens on each invoice until one is big enough. Made-up example: $600, $10 and $10 waiting, and a $500 invoice. (Accounting, [ROADMAP](../ROADMAP.md) 19)
13. **The chargeback report is loaded in one request.** If the Supabase project limits a request to 1,000 rows (its usual default; not checked on the live project), a date range with more check out lines than that would come back short with no warning.
14. **Test and real check outs are kept apart by the page, not the database.** A check out is test or real by its item alone. A direct request could save a real item against the Test Department, which would then show on a real report.
15. **The database accepts a negative invoice total**, and `receive_packing_slip()` accepts a document already used as an invoice. Both need an admin.

## Where the arithmetic lives

| Calculation | Place | Copies |
|---|---|---|
| Check out cost | `apparel.tx_cost_handling()` (latest: `20261127120000_checkout_cost_from_database.sql`) | One |
| Invoice costs applied | `apparel.apply_invoice_costs()` (`20261104120000_…`) | One |
| Logo spreading, matching keys | `supabase/functions/invoice-extract/spread.ts` | Matching keys copied in `index.html`; must stay identical |
| Combining repeated invoice lines | `combineInvoiceLines` in `index.html` | One |
| Coding report | `apparel.coding_report()` (latest: `20261118120000_checkout_by_department.sql`) | One. Grouping by code and the department 10 lines are drawn in `index.html` (`codingSummary`) |
| Chargeback report | `runReport` in `index.html` | One, in the browser |

Tests that pin these down: [TESTING.md](TESTING.md).
