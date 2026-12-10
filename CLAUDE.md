# Rexius Apparel Tracker

Internal app for issuing high-vis apparel to employees, tracking inventory and producing department chargeback reports. It also holds the Employee Apparel Program's leftover stock, as a separate inventory. The front end is a single page (`index.html`) on GitHub Pages. Data and server code live in Supabase. **README.md is the full manual**: read the section for a feature before changing it, and keep it up to date in the same commit.

This repository is public, and GitHub Pages serves every file in it. Never commit secrets, passwords or personal email addresses, and keep real vendor names, invoice numbers and amounts out of the manual, the tests and the examples: use made-up ones (the vendor example was replaced with a made-up one on 2026-11-28).

## Where things live

- **Live app:** https://rexiusfleet.github.io/rexius-apparel/. Every push to `main` goes live within a minute or two.
- **Supabase project:** `hibjqcgitqtgmkurghlw`, shared with another app.
  - Everything for this app is in the `apparel` schema.
  - Don't change project-wide settings.
  - Supabase backs the database up daily (README, Backups). A restore rolls back the other app too, and the document files in Storage are not backed up.
  - Don't send requests to the project from tests; it's live data.
- **`index.html`:** the whole front end, with no build step. Its three CDN `<script>` tags carry `integrity` fingerprints: change a version and its fingerprint together, and only use files the package itself ships (README, Outside libraries). Colours are CSS variables, with light values first and dark overrides after.
  - **Saves are guarded against a second tap and a stale screen** (since 2026-11-29). The check out cart is locked while a check out is saving, and the confirmation is drawn from what was sent, so it shows only what was recorded, with the cost the database charged (the insert reads `unit_cost` back). Cart prices come from the inventory view (`costOf`), refreshed on opening Check out and on returning to the app with a cart. Adjust count and Overflow moves disable their button while saving, and Adjust saves through `apparel.record_count()`, which works out the change under the same per-item lock as a check out and stamps `items.last_counted_at` even when nothing changed (since 2026-12-06). Packing slip and invoice saves can't run twice. *Receive one item* sends a cost only when one was typed. Employee Apparel saves lock their button, a box count sets counts (so a repeat changes nothing) and a give-out carries a request id the database saves once. Keep the same guards on any new save.
- **`supabase/migrations/`:** SQL files, run by hand in the SQL Editor in date order. Write them to be safe to re-run.
- **`supabase/functions/`:** Edge Functions. Gateway settings are in `supabase/config.toml`, and all deploy with `--no-verify-jwt`.
  - `admin-users`: admin-only user management, including each user's department and employee number. It changes the password of a login only if it made it (`app_users.login_made_by_apparel`), because the logins are shared with the Recruiter.
  - `apparel-rexius-signin`: signs in people who open Apparel from the Rexius employee app (since 2026-12-09; README, Sign-in from the Rexius app). It sends the one-time `?code=` server to server to `app.rexius.com`, gets back an employee number, and signs in the active `app_users` row with that `employee_id`, whose login carries the same `app_metadata.rexius_emp_id`. It never creates a login or a row. The rules shared with `admin-users` are in `_shared/rexius.ts`, and they match the Recruiter's: one login per employee across both apps, and a number never moves between logins.
  - `invoice-extract`: reads a packing slip or invoice with Claude and returns lines for review. Secret: `ANTHROPIC_API_KEY_APPAREL`. Fee spreading and the matching keys are in `spread.ts`. `index.html` has copies of the matching keys, which must stay identical: `spread.test.ts` checks them (since 2026-12-02).
  - `low-stock-alert`: emails every active admin when a stock change drops an item to its reorder point, or drops its rack there while overflow has more (a refill alert). Every email also lists everything else low ("Also low stock", from `apparel.low_stock_items()`), and items still low a week after their last email get a weekly reminder, queued at 7 am Pacific on weekdays by the pg_cron job `apparel-low-stock-reminders` (since 2026-12-04). Inventory warns admins when the latest real alert failed, and its **Low-stock emails** button lists recent ones. Items marked **On order** (`items.on_order_at`, set by `apparel.set_on_order()`, cleared by a receive that ends Low) are left out of reminders for 3 weeks (since 2026-12-05). Database triggers and that job call it through pg_net, and it sends from the app's own dedicated Gmail account. Secrets: `GMAIL_ADDRESS_APPAREL`, `GMAIL_APP_PASSWORD_APPAREL`. Don't connect any other mail account.

## Data model (`apparel` schema)

- **`items`:** one row per SKU, colour and size, with `color` (optional), `unit_cost`, `reorder_threshold`, `side`, `active` and `is_test`. Items with the same name are one product in the picker, grouped by colour then size.
- **No reorder point and side inventory:** `reorder_threshold` can be null, meaning order as needed: never Low or Refill, never emailed, shown as *As needed*. `side` true lists the item under Inventory → Side inventory and last in the picker, and changes nothing else. Fleet Services items have both since 2026-11-24.
- **`transactions`:** stock is the sum of `qty_change`. A checkout is negative, a receive positive, and an adjust is non-zero. A checkout needs a `department_id`: an active one, test for test items and real for real items (`apparel.tx_checkout_department`, checked on insert and on a department change, since 2026-12-03). `performed_by` is who it's for: themselves for checkout users, anyone for admins. `entered_by` is who actually entered it, set by a trigger. A check out's `unit_cost` and `created_at` are set by the database too (`apparel.tx_cost_handling`, since 2026-11-27): the page sends neither, and what a signed-in request sends is ignored. A signed-in check out can't take an item below zero (`apparel.tx_checkout_stock`, since 2026-12-03); the cart stops at what's on hand too.
- **`inventory` view:** gives `on_hand` and `low_stock`, which is `on_hand <= reorder_threshold` (null with no reorder point). The app shows that flag as **Low**.
- **Overflow:** extra stock boxed off the rack. It is still part of `on_hand`. `overflow_moves` holds the moves (`qty` positive into overflow), written only by `apparel.move_overflow()`, admin-only. The `inventory` view adds `overflow`, `on_rack`, `refill` (rack at or below the reorder point with overflow left, shown as **Refill**) and `overflow_location`. Transactions, costs and reports never see it.
- **`invoices`:** every vendor document, not just invoices. `doc_type` is `packing_slip`, `invoice` or `other`.
  - A packing slip adds stock and never changes cost (`apparel.receive_packing_slip`). Since 2026-12-02 the database refuses a document already used, and a repeat vendor and order number unless the page sends `allow_repeat_order` after *Receive it again?*. Vendors compare with `apparel.norm_vendor`, a third copy of `normVendor` that a SQL test checks against `spread.ts`.
  - An invoice adds no stock. It sets item cost to garment price plus logo charges (`apparel.apply_invoice_costs`), logged in `cost_updates`. Since 2026-12-02 it leaves a cost alone when another invoice with a later date set it, and the review says so first. The database also refuses a second invoice with the same vendor and invoice number on the same side, however it is saved (trigger `apparel.invoice_no_repeat`; numbers compare by `apparel.invoice_no_key`, copied as `invNoKey` in the page and checked by a SQL test). Never asked about: a corrected invoice replaces the first by deleting it.
  - Deleting a document runs `apparel.delete_document` (since 2026-12-02): it takes back receives recorded against it and puts back costs it set unless changed since. The page calls it with `p_preview` first and shows the result before asking. Since 2026-12-03 neither it nor Undo can take an item below zero (`apparel.tx_delete_stock`, after any signed-in removal of transactions); the page stops before asking when the preview or the count shows it would.
  - Vendor line matches are saved through `apparel.record_vendor_matches`, which counts each confirmed document's use in `vendor_aliases.uses` (since 2026-12-02).
  - Set-up fees are never in item cost. They sit in `invoices.setup_fees` and are charged to the department with code `10` in the report.
- **`coding_reports`:** one per invoice, for accounting. What's still to charge on check outs fills the invoice total, oldest first, and the check out at the edge is split, so the rest of it goes first on the next invoice (since 2026-12-02). The rest is Stock Up. `coding_report_lines` holds how much of each check out each report charged; `transactions.report_id` is no longer used and is empty. All of it runs in `apparel.coding_report()`. While an invoice has a saved report, the database refuses changes to its total, set-up fees or type; the page offers to delete and remake the report.
- **Employee Apparel Program** (since 2026-12-10; README, Employee Apparel Program): the yearly program's leftover stock, in its own tables so that high-vis items, transactions, reports, costs and low-stock emails never see it. Stage 1 of three; stage 2 receives each year's extras and stage 3 ties in the 2027 program's orders.
  - `program_boxes` (`box_no` is what a box label's scan code carries, as `RXBOX-<n>`), `program_items` (one per vendor style number, colour and size on each side of test mode, with `employee_price`, the rounded price an employee pays, and `unit_cost`, what a department is charged), `program_moves` (stock is the sum of `qty_change` per item and box) and `program_give_outs` (recipient name and department, charge type `employee`, `department` or `none`, and the price charged). The page reads counts from the `program_stock` view.
  - Admin-only, and written only through `apparel.program_count_box()` (sets what a box holds, making the box and new items), `program_give_out()` (refuses more than the box holds; a repeat request id returns the first save), `program_undo_give_out()` and `program_clear_test()`. The page can edit item and box details and nothing else.
  - In `index.html` it is the **Employee Apparel** tab (`view-program`, state in `P`). Its sections use the class `prog-sub`, not `subview`, which the Admin tab's switcher owns.
  - Use made-up style numbers, names and prices in the manual, tests and examples (ZZ100 Sample Polo), never the vendor's real ones.
- **Other tables:** `departments`, `cost_updates`, `vendor_aliases`, `overflow_moves` and `low_stock_alerts` (the email queue and history).
- **No employees:** check outs go by department since 2026-11-18, and the `employees` table and `transactions.employee_id` were deleted the same day.
- **`app_users`:** each user's role is `checkout` or `admin`, and their own `department_id`, which check out fills in on every item. Their Rexius `employee_id` and `login_made_by_apparel` are set only by the Edge Functions (a trigger refuses them from the page).
  - Row-level security lets only active app users in.
  - Checkout users can read and record check outs as themselves.
  - Admins can do everything else.

## How changes go live

- **Page:** commit and push to `main`, but only when the owner says so. Open apps update themselves within about 5 minutes: the `.githooks/pre-commit` hook stamps `<meta name="app-version">` on every commit that changes `index.html` (needs `git config core.hooksPath .githooks` once per clone), and the page reloads when the live stamp differs. Never set the stamp by hand.
- **SQL:** the owner pastes the file into Supabase's SQL Editor and runs it.
- **Edge Functions:** the owner runs `supabase functions deploy <name> --no-verify-jwt` from the repo folder.
- **Secrets:** the owner runs `supabase secrets set NAME=value`. Secret values never go in files or chat.
- **Feature needing all three:** run the SQL first, then deploy the function, then push the page.
- **Clean up after a merge:** once a pull request is merged or a branch is fully in `main`, delete the branch on this Mac with `git branch -d` (never `-D`) and remove its folder under `.claude/worktrees/`, unless a chat still works in it. GitHub deletes the branch there itself, and fetches drop deleted GitHub branches (`fetch.prune`, since 2026-12-08).

## Testing

- **No local Deno:** test pure logic with Node, for example `node supabase/functions/invoice-extract/spread.test.ts`, `node supabase/functions/low-stock-alert/message.test.ts` and `node supabase/functions/_shared/rexius.test.ts`.
- **GitHub runs all four test commands** on every push and pull request (the **Tests** job, `.github/workflows/tests.yml`, since 2026-11-28) and shows a tick or a cross on the commit. It only reports: it doesn't stop a push going live. Run them yourself first.
- **SQL:** `node testing/sql/run.test.mjs` (run `npm install` in `testing/sql` once). It builds the whole database in an in-memory Postgres (PGlite) from `sql_history/apparel_schema_public.sql` and every migration in date order, with stand-ins for Supabase's `auth`, `storage` and `net.http_post`, then checks permissions, costs, alerts, overflow and coding reports. Add a test there with any SQL change.
- **Don't trust "safe to re-run" on an old migration.** Later files replace earlier functions and views. Check with `rerun()` in `testing/sql/harness.mjs` before saying a file can be run again.
- **Sample documents:** `testing/test-packing-slip.pdf` and `testing/test-invoice.pdf`, rebuilt by `python3 testing/make_test_documents.py`.
- **Test mode** (Admin → Test mode) keeps test items, departments and documents apart from real data. Use it to try a feature end to end. The Test Product (`TEST-S`, `TEST-M`, `TEST-L`) has a reorder point of 2.

## Working with the owner

The owner runs all the setup steps (SQL, deploys, secrets) themselves.
- Give one step at a time, with the exact clicks or command.
- Say what success looks like, and wait for confirmation before the next step.
- Keep explanations and costs in plain language.
