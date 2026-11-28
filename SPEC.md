# Rexius Apparel Tracker: what it is and why

This says what the app is for. How each feature works is in [README.md](README.md); the rules behind them are in [docs/](docs/BUSINESS-RULES.md).

Each statement here is one of: **built** (in the code today), **approved** (the owner has decided it), **proposed** (not decided) or **unverified** (couldn't be confirmed from the repository).

## Purpose

Rexius buys branded high-vis apparel ahead of need and hands it out to staff. The app answers three questions:

1. What do we have, and what needs reordering?
2. What was handed out, by whom, and which department pays?
3. When a vendor invoice arrives, how does accounting code it across departments?

## Who uses it

| Who | What they do | Role in the app |
|---|---|---|
| Staff who hand out or collect apparel | Check out items on a phone, look at stock | `checkout` |
| The people who run the apparel stock | Receive, count, move to overflow, read vendor paperwork, run reports, manage users | `admin` |
| Accounting | Receives the invoice coding report (PDF or CSV). Doesn't sign in. | none |

Only people an admin has added can use it. There is no self sign-up in the app.

## What it does today (built)

- **Check out** by scanning a QR label or picking from a list. Each line is charged to a department, filled in from the user's own.
- **Inventory**: on hand per item (product, colour, size), Low and Refill tags, overflow, side inventory, count adjustments.
- **Receive**: read a packing slip to add stock; read an invoice to set item costs; or add one item by hand.
- **Documents**: every vendor paper filed, with what it did.
- **Reports**: department chargebacks for any date range; an invoice coding report per invoice.
- **Low-stock and refill emails** to admins.
- **Admin**: items, departments, users, QR labels, Test mode.

The products are high-vis tees (short and long sleeve), a sweatshirt, safety vests, a ball cap and Fleet Services tees. The exact list is whatever is in Admin → Items.

## Principles

| Principle | Status |
|---|---|
| **Quick at the rack.** Checking out takes a scan and a tap, on a phone. | Built; approved |
| **The count is trustworthy.** Stock is the sum of recorded changes, and every change says who made it. | Built; approved |
| **A charge doesn't change after the fact.** A check out keeps the cost and department it was recorded with. | Built; approved |
| **Stock and cost come from different papers.** Packing slips add stock; invoices set cost. | Built; approved |
| **Set-up fees stay out of item cost** and go to department 10. | Built; approved |
| **People decide, the app records.** Nothing is ordered, billed or posted automatically. Documents read by AI are reviewed before anything is saved. | Built; approved |
| **Cheap and simple to run.** One page, no build step, free hosting, a few cents per document read. | Built; approved |
| **Rexius can run it without its first developer or any one AI tool.** | Approved as a goal; see [docs/OPERATIONS.md](docs/OPERATIONS.md) for what still depends on one person |
| **Every correction leaves a trace.** | Proposed. Today an undo deletes the row. See [docs/INVENTORY.md](docs/INVENTORY.md) |
| **Costs are hidden from checkout users.** | Built in the page only; the database still lets them read item costs. See [docs/SECURITY-PRIVACY.md](docs/SECURITY-PRIVACY.md) |

## Using it on a phone

Check out and looking at Inventory are the phone jobs. Scan to adjust, photographing a packing slip and Overflow also work on a phone. Reports, coding reports, labels and the Admin lists are laid out for a computer but open on a phone.

Built to prevent mistakes at the rack:

- The Confirm button turns off while a check out is being saved.
- A summary by department before confirming, and a "✓ Checked out" note afterwards that stays until dismissed.
- "More than on hand" shows in orange when the cart asks for more than the count (it warns; it doesn't block).
- Each line shows its *Charge to* department; Confirm stays off until every line has one.

Known limits:

- **No offline use.** With no signal, nothing saves. Don't add offline check outs without first working out how they sync and what happens to stock counts.
- **Counts refresh when a screen opens or after an action**, not live. Two phones can each show the last one of an item.
- **A check out whose reply is lost** (signal drops after the tap) may have saved. There is no duplicate guard beyond the button turning off. See [docs/INVENTORY.md](docs/INVENTORY.md).

## Not part of the app

- **Employee records.** Removed on 2026-11-18: a check out records the department and the user who did it, not who received the item. No HR or payroll link.
- **Purchase orders.** Ordering happens outside the app. The app first hears of an order when its packing slip or invoice is read.
- **Returns and exchanges** as their own action. See [docs/BUSINESS-RULES.md](docs/BUSINESS-RULES.md).
- **Posting to an accounting system.** Reports are handed to accounting as PDF or CSV.
- **Automatic reordering.** Emails tell admins; people order.
- **Single sign-on and two-step sign-in.** Sign-in is email and password. Earlier discussions mentioned company-email sign-in and two-factor; neither is in the code.

## Outside services in use

Supabase (database, sign-in, file storage, functions), GitHub Pages (hosting), the Claude API (reading documents, admin-only), Gmail (alert emails from a dedicated account), and two CDNs for three libraries. Detail in [ARCHITECTURE.md](ARCHITECTURE.md).

## Open product and business questions

Kept in one place: [ROADMAP.md](ROADMAP.md), under *Decisions needed*.
