# Inventory: how stock is counted and what protects it

Describes what the code does as of 2026-11-28, checked against the SQL files and `index.html`. How to use each screen is in [README.md](../README.md). Nothing here is a proposal unless it says so.

## The model

- **An item** is one product in one colour and one size, with its own SKU, QR label, cost and reorder point (`apparel.items`). Items with the same name are shown as one product.
- **Stock is not stored.** An item's on-hand count is the sum of `qty_change` over its rows in `apparel.transactions`. The `apparel.inventory` view does the sum.
- **Three kinds of stock change**, and the database checks the sign of each (`qty_sign`):

  | Type | Sign | Made by | Carries |
  |---|---|---|---|
  | `checkout` | negative | any active user | a department (required), cost set by the database |
  | `receive` | positive | admins | optionally a cost and a link to a vendor document |
  | `adjust` | not zero | admins | an optional reason |

- **One location, plus overflow.** Overflow is a second number per item saying how many of the on-hand count are boxed off the rack (`apparel.overflow_moves`, written only by `apparel.move_overflow()`). It never changes on hand, cost or any report.
- **Starting stock** was entered as receives (README, First-time data entry). There is no separate opening-balance record.
- **Stock counts** are adjustments: the admin types the actual count and the app saves the difference.

## Reorder points (the stock buffer)

- One `reorder_threshold` per item (so per product, colour and size). Admins set it under Admin → Items.
- **Low** = on hand (rack and overflow together) at or below the reorder point. **Refill** = rack at or below it while overflow has some.
- Blank means *order as needed*: never Low, never Refill, never emailed.
- When a change takes an item across its reorder point, admins get one email. The email never orders anything.
- **Stock on order is not tracked.** The app knows nothing about an order until its packing slip is read, so on hand never includes what's coming.
- Who decides to reorder, and how much: people, outside the app. No policy for this is recorded in the repository.

## What happens when things go wrong

"Enforced by" says where the protection lives. "Page" means only `index.html` checks it; a request sent straight to the database would get through.

| Situation | What happens today | Enforced by |
|---|---|---|
| A check out with several lines partly fails | All lines save or none. The page sends them as one insert. | Database (one statement) |
| A packing slip or an invoice's costs partly fail | All or nothing: `receive_packing_slip`, `apply_invoice_costs`. | Database function |
| The Confirm button is tapped twice | The button turns off until the save answers. | Page |
| The save succeeds but the reply never arrives (signal drops) | The page shows an error and keeps the cart. Confirming again records it **twice**. Nothing detects the duplicate. | **Not protected** |
| Same packing slip read twice | The page warns when the vendor and order number were already received. An admin can go ahead. | Page (warning) |
| Checking out more than is on hand | An orange "more than on hand" note. The check out still saves, and the count goes below zero. | **Not blocked** |
| Two people check out the last one at once | Both save; the count goes to −1. Each phone showed the count from when its screen last loaded. | **Not blocked** |
| Wrong quantity, item or size on a check out | Admin uses Undo in Recent activity (which **deletes** the row) and checks out again. | Page + admin-only delete |
| Wrong person or department on a check out | Admin uses Edit, which changes the row in place. `entered_by` can't be changed. | Database trigger for `entered_by`; nothing records the old values |
| Undo or Edit of a check out that is on a saved coding report | The page refuses until the report is deleted. | **Page only.** The database would accept it from an admin |
| A count disagrees with the shelf | Admin adjusts; the difference is saved with an optional reason. | Database (admin-only) |
| Stock drops below the overflow number | Overflow is cut to match, with an automatic note. | Database trigger |
| A check out and an overflow move on the same item at once | They take the same lock and go one at a time. | Database (advisory lock) |
| The alert email step fails | The stock change still saves; the failure is a warning. | Database trigger |
| Deleting an item or department that has history | Refused. Deactivate it instead. | Database (foreign keys) and page |
| Signed-in session has expired at the moment of saving | The save fails with a message and the cart is kept. | Supabase |

## Returns, exchanges, damaged and lost stock

There is no return or exchange action.

- A return today is either an **Undo** of the check out (the charge disappears with it) or an **Adjust** upward (the stock comes back but the department is still charged).
- Damaged, lost or written-off stock is an **Adjust** downward with a reason. It is charged to nobody.
- Which of these Rexius wants for a returned item, and whether a department should be credited, has not been decided. See [ROADMAP.md](../ROADMAP.md).

## History

- Every row in `transactions` has when, who it's for (`performed_by`) and who entered it (`entered_by`).
- Recent activity shows the newest 60. Older check outs are reached through Reports for a date range. Receives and adjustments older than the newest 60 have no screen; they are still in the database.
- **Deleted rows leave nothing behind.** Undo, and *Clear test activity* for test items, remove rows for good. The daily database backup is the only record, for about a week.
- Overflow moves keep their own history; the Overflow window shows the last five.

## Items coming and going

- New sizes, colours and products are added under Admin → Items. A new item starts with no stock.
- An item is retired by deactivating it. Its history and past charges stay.
- Renaming an item, or changing its colour, size or SKU, changes how **every past transaction and report shows it**, because reports look the name up at the time they are opened. Counts and amounts don't change. An old QR label stops scanning if the SKU changes.

## Findings for follow-up

These are observations, not approved work. Each is on the [ROADMAP.md](../ROADMAP.md).

1. A check out can be recorded twice when the reply is lost. No request id or other duplicate guard exists.
2. Stock can go below zero. Whether to block or only warn is a business choice.
3. Undo deletes history. A reversing entry would keep the trace; that is a change in behaviour and needs approval.
4. Editing a check out leaves no record of what it said before.
5. The "on a saved coding report" lock is in the page only.
6. No test covers a count going below zero or a repeated check out.
7. The check out confirmation is drawn from the cart after the save, not from what was sent. A scan or a tap on "+" that lands while the save is under way shows as checked out and is cleared from the cart, but was never recorded.
8. Adjust count, the Overflow move and the packing slip Confirm can each be saved twice by a second tap while the first is still under way. A count of 10 corrected to 7 twice ends at 4.
9. Adjust count works out its change from the count the page last loaded. A check out made on another device in between throws the result off by that amount.
10. The manual Receive form always sends the cost the page loaded earlier, so it can put back an old cost after an invoice changed it on another device.
