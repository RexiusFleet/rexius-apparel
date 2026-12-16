# Rexius Apparel Tracker

Internal app for issuing branded high-vis apparel, tracking inventory, and generating department chargeback reports. Single HTML file on GitHub Pages, data in Supabase.

## Where it lives

- **Repository:** https://github.com/RexiusFleet/rexius-apparel (the Rexius company GitHub account). It was moved here from the personal `andy-rexius` account on 2026-10-29; the old address redirects, but use the new one.
- **Live app:** https://rexiusfleet.github.io/rexius-apparel/ — served by GitHub Pages from the `main` branch, so every push to `main` goes live within a minute or two.
- **Supabase project:** `hibjqcgitqtgmkurghlw` ("AM Projects"), shared with another app. Do not change the project-wide Auth Site URL for this app; it signs in from the Rexius app or with email and password and never sends auth emails.

If the repository ever moves again, update the `ALLOWED_ORIGINS` list in the four Edge Functions the page calls (`supabase/functions/admin-users/index.ts`, `supabase/functions/invoice-extract/index.ts`, `supabase/functions/program-extract/index.ts` and `supabase/functions/apparel-rexius-signin/index.ts`) to the new `*.github.io` origin and redeploy them, or the browser will be blocked by CORS. Also set the `APPAREL_APP_URL` secret to the new address, so low-stock emails link to it.

## Files

- `index.html` — the whole app. The Supabase URL and anon key are set at the top of the `<script>` block.
- `.githooks/pre-commit` — stamps a new `app-version` into `index.html` on every commit that changes it, so open copies of the app update themselves (see "Updates reach open apps on their own" below). Turn it on once per copy of the repo with `git config core.hooksPath .githooks`.
- `CLAUDE.md` — a short orientation Claude Code reads at the start of every session: where things live, how changes go live and how to test. Keep it in step with this README.
- `assets/` — Rexius logo files referenced by `index.html` (full-colour logo on the login screen, white wordmark in the top bar, leaf mark for the login backdrop). The home-screen and dock icon (`apple-touch-icon.png`) is the leaf on light green with a dark green **APPAREL** band, filled to the edge with no see-through areas so no black outline shows; `favicon.png` is the same without the word. The Recruiter app uses the reverse colours. Deploy this folder alongside `index.html`.
- `supabase/migrations/20261027170000_move_to_apparel_schema.sql` — **current layout**: everything lives in its own `apparel` schema (`apparel.items`, `apparel.transactions`, …). Run once after an admin has exposed the `apparel` schema under Project Settings → Data API. Older scripts are kept in `sql_history/`. Only `apparel_schema_public.sql` is still used, as the first file for a new project and by the saved tests; the rest are for reference only.
- `supabase/migrations/20261029100000_seed_highvis_items.sql` — the starting product list (short-sleeve tee, long-sleeve tee, sweatshirt and safety vest in S–4XL, plus a one-size ball cap: 29 items), built from the "High-Vis Product Info" sheet. Run once, the same way; safe to re-run after the sheet changes, and it renames the original HV-TS-* tee SKUs in place if they were loaded earlier. Don't re-run it after the Hi-Vis, vest and cap colours file below, which renamed these SKUs.
- `supabase/migrations/20261102120000_test_product.sql` — test flags on items and invoices, plus the starting **Test Product** (`TEST-S`, `TEST-M`, `TEST-L`). See "Test product and test mode" below. Run once, the same way.
- `supabase/migrations/20261102180000_test_employee_department.sql` — test flags on employees and departments, plus **Test Employee** and **Test Department** (code `TEST`), so a test checkout touches nothing real. Run once, the same way, after the test product script. (Test Employee is no longer used since check outs went by department.)
- `supabase/migrations/20261118120000_checkout_by_department.sql` — check out by department: each user's own department (`apparel.app_users.department_id`), check outs that need a department and no employee, the Users screen's department column, and coding reports that list who checked each item out. See "Check out by department" below. Run once, the same way, before deploying `admin-users` and pushing the page. **Don't run it again** since the split file below: it runs without an error and puts back the old coding report, which would charge every check out again in full on the next report saved (see the warning at the top of the file).
- `supabase/migrations/20261118170000_admin_checkout_for_others.sql` — lets admins record check outs for any user, while everyone else still checks out only as themselves, and adds `entered_by`, who actually entered each transaction. Run once, the same way, before pushing the page that goes with it; safe to re-run.
- `supabase/migrations/20261118190000_item_colors.sql` — item colours: `apparel.items.color`, moves a colour already in an item's name into it, and puts the colour in low-stock emails. See "Colours" below. Run once, the same way, before deploying `invoice-extract` and pushing the page. Don't run it again: later files have built on it, and it now stops with an error and changes nothing.
- `supabase/migrations/20261118200000_fleet_services_black.sql` — makes every item with "Fleet Service" in its name Black and puts BL in its SKU in front of the size (`FS-SS-L` becomes `FS-SS-BL-L`). Their old labels won't scan afterwards, so reprint them. Safe to re-run. Don't re-run the earlier Fleet Services tees file after it.
- `supabase/migrations/20261118210000_hivis_vest_cap_colors.sql` — colours for the starting items: Hi-Vis tees and sweatshirt become *High-Vis Yellow* (`HV-SS-L` → `SS-HVY-L`), safety vests *Yellow* (`RX-SV-L` → `SV-YL-L`) and the ball cap *Black* (`RX-BC` → `BC-BL`). The HV- and RX- in front are dropped, since the colour code says it. It also adds an *Orange* safety vest for every yellow one (`SV-OR-L`), copying its reorder point and starting cost, with 0 on hand. Their old labels won't scan afterwards, so reprint them. Test items are left alone. Safe to re-run. Don't re-run the starting product list file after it.
- `supabase/migrations/20261123120000_overflow.sql` — overflow: the `apparel.overflow_moves` table, `apparel.items.overflow_location`, the `apparel.move_overflow()` function, the overflow columns on `apparel.inventory`, and the *refill* kind of low-stock alert. See "Overflow" below. Run once, the same way, before deploying `low-stock-alert` and pushing the page. Don't run it again: later files have built on it, and it now stops with an error and changes nothing.
- `supabase/migrations/20261124120000_side_inventory.sql` — side inventory and items with no reorder point: `apparel.items.side`, a reorder point that can be blank, and `side` on `apparel.inventory`. The first run also moves every Fleet Services item to side inventory with no reorder point. See "Side inventory" below. Run once, the same way, before pushing the page; safe to re-run until `20261205120000_on_order.sql` has run, after which it stops with an error and changes nothing.
- `supabase/migrations/20261125120000_safety_vests_to_50.sql` — one-off stock count: adjusts every active safety vest (Yellow and Orange, every size) to 50 on hand, recorded as Adjust entries with the reason "Stock count: safety vests set to 50 (2026-11-25)". Put your app sign-in email on its `v_email` line before running; it changes nothing otherwise. Running it again does nothing, so later check outs are never wiped out.
- `supabase/migrations/20261127120000_checkout_cost_from_database.sql` — the database sets every check out's cost (the item's cost at that moment) and time, whatever the request sends, so nobody signed in can record a check out at their own cost or date. Receives, adjustments and rows added in the SQL Editor are unchanged. Run once, the same way; nothing to deploy or push, and safe to re-run.
- `supabase/migrations/20261202210000_split_checkouts_across_coding_reports.sql` — invoice coding reports split the check out at the edge across invoices (see "Invoice coding reports" below): the `apparel.coding_report_lines` table (how much of each check out each report charged), check outs already on a report moved into it whole, and new `apparel.coding_report()` and `apparel.delete_document()`. `transactions.report_id` is emptied and no longer used. Run once, the same way, before pushing the page; safe to re-run, and running it again is the repair if an older coding report file is ever run again.
- `supabase/migrations/20261202230000_lock_coded_invoice_figures.sql` — an invoice with a saved coding report can't have its total, set-up fees or type changed until the report is deleted (a trigger on `apparel.invoices`). Its check query at the bottom lists any invoice already out of step with its saved report. Run once, the same way, before pushing the page; safe to re-run.
- `supabase/migrations/20261209120000_rexius_signin.sql` — sign-in from the Rexius app: `employee_id` and `login_made_by_apparel` on `apparel.app_users` (only the Edge Functions can set them), the service-role-only `apparel.auth_user_ids_by_employee()`, and employee numbers on the Users screen's list. See "Sign-in from the Rexius app" below. Run once, the same way, before deploying `admin-users` and `apparel-rexius-signin` and pushing the page; safe to re-run.
- `supabase/migrations/20261210120000_employee_apparel_program.sql` — the Employee Apparel Program's own inventory, as first built with stock kept by box: the `apparel.program_items`, `program_moves` and `program_give_outs` tables, the `apparel.program_stock` view, and the admin-only functions that record a give-out, undo one and clear test data. Nothing in it touches the high-vis tables. See "Employee Apparel Program" below. Run once, before the next file. Not safe to re-run once the next file has run: it stops with an error and changes nothing.
- `supabase/migrations/20261210180000_employee_apparel_no_boxes.sql` — takes the boxes out of the Employee Apparel Program: deletes `apparel.program_boxes` and `program_count_box()`, keeps each item's count, and adds `apparel.program_add_stock()` (adds counted stock, once per request id) and `apparel.program_set_count()` (Adjust). Run once, the same way, before pushing the page; safe to re-run, but run the program year file again after it.
- `supabase/migrations/20261214120000_employee_apparel_paperwork.sql` — packing slips and invoices for the Employee Apparel Program: the `apparel.program_documents` and `program_cost_updates` tables, and `apparel.program_receive_slip()`, `program_apply_invoice()` and `program_delete_document()`. Run once, the same way, before deploying `program-extract` and pushing the page; safe to re-run, but run the coding reports and program year files again after it.
- `supabase/migrations/20261214200000_employee_apparel_coding_reports.sql` — invoice coding reports for the Employee Apparel Program: the `apparel.program_coding_reports` and `program_coding_report_lines` tables, `apparel.program_coding_report()` and `program_delete_coding_report()`, and newer versions of `program_undo_give_out()` and `program_clear_test()`. Run once, the same way, before pushing the page; safe to re-run.
- `supabase/migrations/20261214230000_employee_apparel_program_year.sql` — makes the program year part of what an Employee Apparel item is: the same style number, colour and size in two years are two items. It changes the `program_items_identity_key` index, adds `apparel.program_line_year()`, and holds newer versions of `program_add_stock()` and `program_item_for_line()`. It changes no rows. Run once, the same way, before deploying `program-extract` and pushing the page; safe to re-run.
- `supabase/migrations/20261216120000_item_photos.sql` — item photos: creates the `apparel-photos` Storage bucket (JPEG, 1 MB per file; a photo opens by its exact link with no sign-in, and only admins can list, add, replace or remove one), the `apparel.item_photos` table (one photo per style number and colour on each side of test mode), `apparel.set_item_photo()`, `apparel.remove_item_photo()` and `apparel.clear_test_item_photos()`, and a trigger that moves a photo with its style number and colour when Edit changes them. Used by Employee Apparel so far. It changes no items, stock or costs. Run once, the same way, before pushing the page; safe to re-run.
- `supabase/migrations/20261207120000_refuse_repeat_invoices.sql` — the same invoice can't be saved twice: no two invoices on one side of test mode with the same vendor and invoice number (a trigger on `apparel.invoices`, and `apparel.invoice_no_key`; see "The same invoice twice" below). Its check query at the bottom lists invoices saved before it that already repeat. Run once, the same way, before pushing the page; safe to re-run.
- `supabase/migrations/20261203120000_no_checkout_below_zero.sql` — a check out can't take an item below zero (a trigger on `apparel.transactions`; see "Never more than on hand" below). Its optional query at the bottom lists items already below zero. Run once, the same way, before pushing the page; safe to re-run.
- `supabase/migrations/20261206120000_record_counts.sql` — last counted: `last_counted_at` and `last_counted_by` on `apparel.items` and `apparel.inventory` (filled in from earlier count adjustments the first time it runs), and the admin-only `apparel.record_count()` that Adjust count saves through. Holds the current version of `apparel.inventory`. See "Finding and counting items on Inventory" below. Run once, the same way, before pushing the page; safe to re-run.
- `supabase/migrations/20261205120000_on_order.sql` — the *On order* mark: `on_order_at`, `on_order_note` and `on_order_by` on `apparel.items` and `apparel.inventory`, the admin-only `apparel.set_on_order()`, a trigger that takes the mark off when a receive ends Low, and reminders that skip items on order for 3 weeks. Holds the current versions of `low_stock_items()`, `queue_low_stock_reminders()`, `claim_low_stock_alerts()` and `apparel.inventory`. See "On order" below. Run once, the same way, before deploying `low-stock-alert` and pushing the page; safe to re-run until `20261206120000_record_counts.sql` has run, after which it stops with an error and changes nothing.
- `supabase/migrations/20261204120000_low_stock_reminders.sql` — weekly reminders about items still low, and the "Also low stock" list on every low-stock email: `apparel.low_stock_items()`, `apparel.queue_low_stock_reminders()`, a `reminder` column on `apparel.low_stock_alerts`, and the 7 am pg_cron job. See "Reminders and Also low stock" under "Low-stock emails" below. Turn on pg_cron first; run once, the same way, before deploying `low-stock-alert`; safe to re-run until `20261205120000_on_order.sql` has run, after which it stops with an error and changes nothing.
- `supabase/migrations/20261203170000_no_delete_below_zero.sql` — undoing a receive or deleting a packing slip can't take an item below zero (a trigger on `apparel.transactions`; see "Never more than on hand" below). Run once, the same way, before pushing the page; safe to re-run.
- `supabase/migrations/20261203150000_checkout_department_check.sql` — a check out can only be charged to an active department, a test one for test items and a real one for real items (a trigger on `apparel.transactions`; see "Check out by department" below). Its optional query at the bottom lists check outs already on the wrong kind of department. Run once, the same way; nothing to push. Safe to re-run.
- `supabase/migrations/20261118150000_drop_employees.sql` — deletes the `apparel.employees` table and `employee_id` on check outs, once check outs went by department. Can't be undone; safe to re-run.
- `supabase/migrations/20261102210000_low_stock_alerts.sql` — low-stock emails: the `apparel.low_stock_alerts` queue, the triggers on `apparel.transactions` that fill it when a stock change takes an item down to its reorder point, and the claim function the email function uses. Turns on the `pg_net` extension. See "Low-stock emails" below. Run once, the same way.
- `supabase/migrations/20261103120000_reorder_points_10.sql` — sets the reorder point of every item to 10, except ball caps and test items, which keep theirs. Changing a reorder point never sends a low-stock email. Run once, the same way; safe to re-run.
- `supabase/migrations/20261110120000_invoice_coding_reports.sql` — invoice coding reports: the `apparel.coding_reports` table, a `report_id` on check outs, and the `apparel.coding_report()` function that previews or saves one. See "Invoice coding reports" below. Run once, the same way, before pushing the page that goes with it. **Never run it again on a project that has had `20261118120000_checkout_by_department.sql`:** it runs without an error and breaks every coding report (see the warning at the top of the file, and *Old SQL files run again by mistake* under Testing).
- `supabase/migrations/20261104120000_packing_slips_and_invoice_costs.sql` — packing slips and invoices: document type, order number and set-up fees on `apparel.invoices`, the `apparel.cost_updates` history, display columns on vendor matches, and the two database functions that receive a packing slip or apply an invoice's costs all at once. See "Packing slips and invoices" below. Run once, the same way, before deploying the `invoice-extract` function that goes with it; safe to re-run.
- `supabase/migrations/20261103150000_fleet_services_tees.sql` — adds the Fleet Services short- and long-sleeve tees in S–4XL (14 items, `FS-SS-*` and `FS-LS-*`, category Shirt, reorder point 12). Run once, the same way; safe to re-run until the Fleet Services black file below has run.
- `testing/` — `test-packing-slip.pdf` and `test-invoice.pdf`, a made-up vendor's packing list and invoice for trying packing slip and invoice reading in test mode, and `make_test_documents.py`, which rebuilds both (`python3 testing/make_test_documents.py`). Deploy this folder alongside `index.html`; the app links to the PDFs.
- `testing/sql/` — tests for the rules that live in the database (who can do what, stock and cost, low-stock alerts, overflow, coding reports), run against an in-memory copy built from the SQL files in this repo. See "Tests" below.
- `supabase/migrations/20261027200000_vendor_aliases.sql` — vendor line matches for automatic document reading (`apparel.vendor_aliases`, admin-only). Run once, the same way.
- `supabase/migrations/20261027190000_vendor_invoices.sql` — vendor invoices: creates the private `apparel-invoices` Storage bucket (25 MB per file, PDF/JPEG/PNG/HEIC/WebP), the `apparel.invoices` table and the `invoice_id` link on receive transactions, all admin-only. Run once, the same way.
- `supabase/migrations/20261027180000_drop_employee_no.sql` — drops the employee-number column. Run once, the same way, on a project that was set up before it existed. (Employees themselves are no longer used; see "Check out by department".)
- `supabase/migrations/20261027120000_apparel_rls.sql` — (historical, `public` schema) the row-level security: locks every apparel table to members of `app_users` (the Supabase project is shared with another app) and adds the helper functions the user-management function needs. Supersedes the RLS section of `apparel_schema_public.sql`. Only for building a new project from nothing, in date order; the tables it names no longer exist on the live project.
- `supabase/functions/admin-users/index.ts` — Edge Function that lets admins add people by employee number, change roles, set each user's department, reset passwords (only on logins it made) and deactivate/reactivate apparel users without the service-role key ever reaching the browser.
- `supabase/functions/apparel-rexius-signin/index.ts` — Edge Function that signs in someone who opened Apparel from the Rexius app. See "Sign-in from the Rexius app" below.
- `supabase/functions/_shared/rexius.ts` — the Rexius sign-in rules both functions above use (reading the Rexius app's answer, who may sign in, which login a new user gets), tested with `node supabase/functions/_shared/rexius.test.ts`.
- `supabase/functions/invoice-extract/` — Edge Function that reads a packing slip or invoice with Claude (`index.ts`). The fee spreading and the matching keys live in `spread.ts`, tested with `node supabase/functions/invoice-extract/spread.test.ts`; `index.html` has copies of the matching keys that must stay identical, and the same test checks that they do.
- `supabase/functions/program-extract/` — Edge Function that reads a packing slip or invoice for the Employee Apparel Program with Claude (`index.ts`). It is the program's own copy of `invoice-extract`, matching against the program's items, and it uses `invoice-extract/spread.ts` to spread logo charges.
- `supabase/functions/low-stock-alert/` — Edge Function that sends the queued low-stock emails from the app's Gmail account (`index.ts`). The grouping and wording live in `message.ts`, tested with `node supabase/functions/low-stock-alert/message.test.ts`.
- `supabase/config.toml` — Supabase CLI config (turns off gateway JWT checks for all four functions; `admin-users` and `invoice-extract` verify the token themselves, and `apparel-rexius-signin` is called before anyone is signed in).

## Supabase setup (one time)

1. SQL Editor → run `sql_history/apparel_schema_public.sql`, then the files in `supabase/migrations/` in date order. (An existing project that is already on the `apparel` schema needs none of this.)
2. Before the file that moves everything to the `apparel` schema (`20261027170000_move_to_apparel_schema.sql`), add `apparel` under Project Settings → Data API → Exposed schemas, as that file's header says.
3. Authentication → Users → add your own login (email + password).
4. SQL Editor → make yourself the first admin (by email, no UUID needed):
   ```sql
   insert into apparel.app_users (user_id, display_name, role, active)
   select id, 'Your Name', 'admin', true
   from auth.users where lower(email) = lower('you@rexius.com')
   on conflict (user_id) do update set role = 'admin', active = true;
   ```
   Every later user is created from inside the app (Admin → Users) once the steps below are done.

## User management: RLS migration + Edge Function

The Supabase project (`hibjqcgitqtgmkurghlw`) is shared with the applicant-tracker app, so the apparel tables are locked down to rows in `apparel.app_users`, and user administration goes through an Edge Function instead of the browser holding any privileged key. Both steps work with a **Developer** role on the Supabase org; nothing needs project-settings access.

### 1. Run the RLS migration (SQL editor)

**Already done on the live project, and not to be repeated there.** These two files work on the old `public.apparel_*` tables, which were moved into the `apparel` schema afterwards. The steps are kept for building a new project from nothing, where they run in date order with the rest.

1. Supabase dashboard → **SQL Editor** → New query.
2. Paste the whole of `supabase/migrations/20261027120000_apparel_rls.sql` and run it. On a new project it drops the earlier policies by name and recreates everything.
   Then do the same with `supabase/migrations/20261027150000_apparel_checkout_role_lockdown.sql`.
3. If this is a fresh project, uncomment the bootstrap block at the bottom (or use the insert in step 4 above) to make the first admin.

What it sets up:

| Who | Can |
|---|---|
| Active member with role `checkout` | read items, departments and on-hand counts, and only their own check outs; record checkout transactions stamped with their own id |
| Active admin, recording | any transaction for any user (a check out for someone else); `entered_by` always records the admin |
| Active admin | all of the above plus receive/adjust transactions, edit and delete items, departments and transactions, and insert/update/delete rows in `apparel.app_users` (never their own row) |
| Anyone else (incl. other-app logins) | nothing |

The second migration, `supabase/migrations/20261027150000_apparel_checkout_role_lockdown.sql`, is what narrows the checkout role to the first row above. Run it after the first one, the same way. In the app, checkout users see only the **Check out** and **Inventory** tabs; Receive, Reports, Employee Apparel and Admin are hidden.

**What checkout users don't see.** No costs or totals anywhere: no price per item or total in the check out cart, no Unit cost column, and none of the three summary boxes on Inventory (low-stock count, units on hand, inventory value). No **Recent activity** either. Their Inventory tab is just the item list with search, category, *Low stock only*, On hand, Reorder at and the **Low** tag. On the page these are the elements marked `admin-only`, hidden whenever the body has the `role-checkout` class.

**Own check outs only.** `supabase/migrations/20261118220000_checkout_users_own_activity.sql` limits what checkout users can read in `apparel.transactions` to check outs recorded as theirs; admins still read everything. On-hand counts still need every row, so the original inventory view was renamed `apparel.inventory_all`, runs as its owner and can't be read directly, and `apparel.inventory` is now a view over it that returns rows only to active app users. Item costs stay readable in the database, because check out uses them. Run the SQL before pushing the page.

`apparel.inventory` gives every app user full on-hand counts (see *Own check outs only* above), and nobody else gets any rows. The migration also creates two helpers that only the service role can call (`apparel.auth_user_id_by_email`, `apparel.admin_list_users`); the function below relies on them, so run the migration before deploying.

### 2. Deploy the `admin-users` Edge Function (Supabase CLI)

Install the CLI once (`npm i -g supabase` or `brew install supabase/tap/supabase`), then from the repo root:

```sh
supabase login                                      # opens the browser; nothing to paste anywhere
supabase link --project-ref hibjqcgitqtgmkurghlw   # creates supabase/.temp (git-ignored)
supabase functions deploy admin-users
```

`supabase/config.toml` sets `verify_jwt = false` for this function so the browser's CORS preflight gets through; the function verifies the caller's token itself and then checks that they are an active admin in `apparel.app_users`. If your CLI version ignores the config file, add `--no-verify-jwt` to the deploy command.

The function uses only the `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` variables that Supabase injects automatically. No secrets are stored in the repo. Requests are accepted from `https://rexiusfleet.github.io`; to test from another origin, set an optional secret `APPAREL_EXTRA_ORIGINS` (comma-separated) with `supabase secrets set`.

Re-run `supabase functions deploy admin-users` whenever `index.ts` changes. Logs are under Edge Functions → admin-users → Logs in the dashboard.

### What admins can do in the app

Admin → **Users**:

- **Add user** — employee number, work email, display name, role and department. No password: they sign in by opening Apparel from the Rexius app (see "Sign-in from the Rexius app" below). Their login is found or made, and the employee number written on it, as that section describes.
- **Employee number** — for someone added before employee numbers, yourself included. It shows only while theirs isn't set, and once saved it can't be changed here.
- **Department** — the person's own department, which check out fills in on everything they check out. Admins can set their own here too.
- **Change role**, **Rename**, **Reset password** (shows the new temporary password once; only on logins Apparel made, since a login the Recruiter made is shared), **Deactivate / Reactivate**.
- Deactivating only flips the apparel `active` flag. The auth user is not banned, because the same login may be in use by the other app.
- An admin cannot change their own role or deactivate themselves; another admin has to do that.

## Sign-in from the Rexius app

Since 2026-12-09 people sign in by opening Apparel from the Rexius employee app, which knows them by their employee number. Only people an admin has added in Admin → Users get in: nobody can sign up or ask to be added. The Recruiter app works the same way, and the two apps share one login per person.

**How it works.** The Rexius app opens Apparel with a one-time code in the address (`?code=…`). The page takes the code out of the address straight away and sends it to the `apparel-rexius-signin` Edge Function. The function:

1. sends the code, from the server, to the Rexius app's sign-in service (`https://app.rexius.com/API/authAPI.php`, header `X-Auth-Code`), which answers with the employee number and name it belongs to. Because that answer comes server to server, the number can be trusted; the same number sent by a browser could not be. The token and project key in the answer are for the Rexius app's own use and are never kept or logged;
2. finds the **active** Apparel user with that employee number (`apparel.app_users.employee_id`), whose login also carries the same number (`app_metadata.rexius_emp_id`, which only the server can write);
3. makes a one-time sign-in for that person's own login (it sends no email) and returns it to the page, which redeems it. From then on it is an ordinary Supabase sign-in, the same as with a password, so the person's role, department and history are their own.

Anyone not added, inactive, or whose login carries a different number gets the same message: they haven't been added to Apparel. The reason is in the function's log (Edge Functions → apparel-rexius-signin → Logs). Opening Apparel from the Rexius app replaces whoever was signed in on that device. Deactivating someone ends their access straight away, however they signed in.

**Adding someone** (Admin → Users → Add user) finds their login in this order, the same rules as the Recruiter's:

1. the login already carrying that employee number;
2. otherwise the login with that email (from the Recruiter, say), if it carries no employee number, which then gets it written on;
3. otherwise a new login, with the email confirmed and no password.

It refuses, and changes nothing, when two logins carry the number, when the number's login and the email's login are different, or when the email's login carries another number. Sort those out in Supabase (Authentication → Users). A number never moves from one login to another. The Users list shows a **Check** tag when someone's number and their login's number disagree; Rexius sign-in refuses them until they match.

**Email and password** still work on the sign-in screen for anyone who has a password. After a cut-over date still to be set, only admins will keep it, as a way in if the Rexius app is down.

**The first version (2026-12-09)** signed everyone in as one shared login, with a token from the Rexius app's server. That is replaced by the steps above: the page no longer uses that token, and clears what it kept (`rx_external_auth_apparel` in the browser). The shared login's Apparel row can be deactivated once everyone has an employee number.

**Setup** (in this order, each once):

1. SQL Editor → run `supabase/migrations/20261209120000_rexius_signin.sql`. Success: *Success. No rows returned*.
2. From the repo folder: `supabase functions deploy admin-users --no-verify-jwt`, then `supabase functions deploy apparel-rexius-signin --no-verify-jwt`. No new secrets.
3. Push the page.
4. Admin → Users → **Employee number** on each person, starting with yourself.

## Deploy to GitHub Pages

Already set up for `RexiusFleet/rexius-apparel`: Settings → Pages → Source "Deploy from a branch", branch `main`, folder `/ (root)`. Pushing to `main` is the deploy.

To stand it up somewhere new:

1. Create a new repository in the `RexiusFleet` organization (private is fine — Pages still works on private repos with GitHub Pro/Team/Enterprise; otherwise use a public repo).
2. Add `index.html`, `assets/` and `testing/` to the root of the repo and commit.
3. Repo → Settings → Pages → Source: "Deploy from a branch" → branch `main`, folder `/ (root)` → Save.
4. After a minute the site is live at `https://<org>.github.io/<repo>/`. Open it on a phone, sign in, and allow camera access when prompted.
5. Add the new origin to `ALLOWED_ORIGINS` in both Edge Functions and redeploy them (see "Where it lives" above).

### Updates reach open apps on their own

People keep the app open for days, often installed on a phone's home screen or the Mac dock, so each push carries a version stamp and the app checks for a newer one:

- **The stamp:** `<meta name="app-version">` near the top of `index.html`. The pre-commit hook sets it to the commit time (UTC) whenever `index.html` is in a commit, so it never needs editing by hand. A copy whose stamp still reads `unstamped` never checks, so a local or test copy doesn't reload itself.
- **When it checks:** 3 seconds after the page opens, every time the app comes back to the front, and every 5 minutes while it's showing. Each check downloads `index.html` fresh (no cache) and compares stamps. GitHub Pages takes a minute or two after a push, so an open app typically updates within about 5 minutes, or straight away the next time it's opened.
- **What happens:** if nobody's in the middle of anything, the app reloads itself straight onto the new version, using an address with `?v=<stamp>` so no cache can hand back the old page. It tidies the `?v=` away afterwards. If someone is mid-task (items in the check out cart, a dialog open, a scanner on, a packing slip or invoice under review, an Employee Apparel count or give-out in progress, or typing in a box), it shows a **"A new version of the app is ready. Reload"** bar at the top instead, and reloads by itself at the next check once they're done.
- **Never loops:** if a reload somehow lands on the old page again, it shows the bar rather than reloading a second time.

### Outside libraries

`index.html` loads three libraries from public CDNs: Supabase's client, the QR scanner and the QR label maker. Each `<script>` tag near the top is pinned to one version and carries a fingerprint (`integrity="sha384-…"`), so a browser refuses a copy that has been changed in any way.

- **Changing a version:** change the address and the fingerprint together, or the library won't load and the app won't start. The fingerprint is `curl -s <address> | openssl dgst -sha384 -binary | openssl base64 -A`, with `sha384-` in front.
- **Use files the package itself ships.** jsDelivr can also make a `.min.js` on the fly for a file that has none (it did for `supabase.min.js`), and such a file can change, so the page uses `supabase.js`, which is the same code.

The anon key is safe to publish: it only grants what the row-level security policies allow, and nothing is readable without an authenticated login that has an active row in `apparel.app_users`.

## First-time data entry

In the app, Admin tab:

1. **Departments** — add each department that gets charged back. **Rename** changes the name and code together in one box, and Cancel changes nothing. Names and codes must each be unique, and a name can't be blank. The box for the department with code `10` warns that changing its code takes the set-up fees away from it (see *Set-up fees in the chargeback report*).
2. **Items** — use "Add one item per colour and size" for each product (e.g. name "Hi-Vis Class 2 Vest", prefix `HV-VEST-C2`, colours `Lime, Orange`, sizes `S, M, L, XL, 2XL, 3XL`). Leave colours blank for a product that only comes in one. Set the unit cost and reorder threshold.
3. **Users** — give each person a department (the **Department** button), so check out fills it in for them.
4. **Print labels** — print a QR label for each item. **Set all to 1** fills in one of each, which is also the quick way to reprint a full set when labels get worn (Avery 5160, 30 per sheet, print at 100% with no scaling). Each label shows the item name in large bold type, the size large under it with the colour smaller beside it, and the SKU small at the bottom.
   - *Wording, on labels only:* "T-Shirt" prints as **Tee**, a " - " in a name prints as a colon ("High-Vis Tee: Short Sleeve"), and a one-size item (size OS, O/S, ONE, One Size, OSFA or One Size Fits All) prints no size, just its colour. Item names, sizes and SKUs in the app don't change, so labels already printed still scan.
   - *Line breaks:* names wrap only at spaces, never inside "Hi-Vis", "Short Sleeve" or "Long Sleeve", so "High-Vis Tee: / Short Sleeve".
   - *Auto-fit:* full size is name 13.5pt and colour 11pt. Before printing, the app measures each item in a hidden copy. If a label won't fit, it first shrinks the colour (down to 8pt) so it stays beside the size, puts it under the size only if that isn't enough, then shrinks the name until it's at most two lines and nothing runs off the label. Every size of one product and colour gets the same type sizes, so a set of labels looks alike.
5. **Receive** tab — enter your current stock on hand for each item so the counts start accurate.

## Packing slips and invoices

What arrived and what it cost come from two different papers, so the app treats them separately.

- **Packing slip.** It comes in the box and lists what actually shipped. Reading one adds those quantities to inventory and leaves costs alone. If the slip is marked up by hand, for example 15 printed and 14 written beside it, the handwritten count is the one received, and the review shows *Ordered 15*.
- **Invoice.** It can arrive before or after the goods and can cover several shipments. Reading one adds no stock. It sets each item's current cost to the garment price plus its share of the logo charges, which future checkouts are charged at. Every change is kept in `apparel.cost_updates`.
- **Set-up fees** (screen set-up, reorder or reset fees) are never part of item cost, so the price per piece stays steady from order to order. They are recorded on the invoice and charged to **department 10** in the chargeback report.

### Reading one

At the top of the **Receive** tab, *Read a packing slip or invoice*: choose which it is, pick the scan, photo or PDF, and press **Read file**. On a phone or tablet, **Take a photo of it** opens the camera and starts reading as soon as the photo is accepted, with no separate upload step. Photos are shrunk to 2200 pixels on the long edge and saved as JPEG before upload, which keeps uploads quick and lets iPhone HEIC photos be read; PDFs and small images go up unchanged. When a photo shows the page against a darker surface, the app finds the page's edges, squares it up and shows the result first: *Use this*, *Use the whole photo* or *Cancel*. It wraps the page from outside and keeps a small margin, so nothing written at the edge is lost. If the paper and the surface are too alike, the page already fills the frame, or the shape isn't four-sided, it skips the crop and uses the whole photo. The detection is `findPageQuad` in `index.html`, with no extra library. The file is saved first, then the `invoice-extract` Edge Function has Claude read it and match each garment and size to one of your items. Nothing is recorded until you confirm the review. If you cancel the review, the read fails, or you start another read, the app asks whether to **delete the file you uploaded** or **keep it in Documents** to read or file later, so abandoned reads don't pile up (since 2026-12-02). A document opened with **Read** from Admin → Documents is never deleted this way.

- **Packing slip review.** Vendor, order number and date at the top. One row per garment and size, with the received quantity, the matched item and how many are on hand now. Confirm with *Receive N pieces*. Confirming runs `apparel.receive_packing_slip`, which adds every line in one go or none of them.
- **The same slip twice.** The database refuses it, so a second tab or a screen left open can't count a box twice (since 2026-12-02). A document that was already used (received, applied as an invoice, or with stock received against it on *Receive one item*) is always refused. A new upload with the same vendor and order number as a slip already received, such as the same slip photographed again, is refused unless you answer Yes to *Receive it again?*: only do that for a real second box of the same order. Vendor names are compared the same way as for vendor line matches, so *Acme, Inc.* and *Acme* are one vendor (`apparel.norm_vendor`, tested against the page's rules). A slip with no order number can only be caught as the same upload.
- **Invoice review.** Vendor, invoice number, date and total at the top. A tick box adds the logo charges to item cost, spread equally over every piece, or over each order's own pieces when the invoice is split into sections. The set-up fees box shows what goes to department 10 and can be corrected. Freight and tax are listed but never added to cost. Each row shows the garment price, the logo share, the new cost and the item's cost now. A totals line checks garments, logos, set-up and other charges against the invoice total. An item billed on more than one line gets the quantity-weighted average. Confirm with *Update N item costs*, which runs `apparel.apply_invoice_costs`, again all or nothing.
- **An older invoice read late.** Invoices can be read in any order, so an invoice never overwrites a cost set by another invoice with a later date (since 2026-12-02). The review says so in an orange box at the top, naming each item and the newer invoice, marks those lines *Stays at $X*, and counts only the costs that will change on the button (*Save invoice* when none will). Saving asks once more before going ahead. The rest of the invoice is still saved, so its set-up fees and coding report work as usual, and the kept lines aren't logged in `cost_updates`. An invoice without a date counts as the day it was applied; one with no date entered on the review always sets cost. Costs changed by hand, and invoices since deleted, never stop an invoice.
- **The same invoice twice.** The database refuses a second invoice with the same vendor and invoice number, however it would get in: read and applied, filed under Admin → Documents, or edited to match (since 2026-12-02). Otherwise its set-up fees would be charged to department 10 twice and its total could be coded for accounting twice. It is never asked about: a corrected invoice from the vendor replaces the first one, so delete the earlier one under **Admin → Documents** first (that puts back the costs it set), then save the new one. The review shows an orange box as soon as the invoice is read, and filing one stops before the file uploads. Vendors are compared the same way as for vendor line matches, and invoice numbers by their letters and digits only, in any case, so *#1001* and *1001*, or *INV 1001* and *inv-1001*, are the same number (`apparel.invoice_no_key`, with a copy as `invNoKey` in `index.html` that a SQL test checks). Test invoices and real ones are kept apart, invoices with no number can't be compared, and packing slips and other documents aren't affected. Two invoices saved before then that already repeat each other are left alone until one's vendor or number changes; the check query at the bottom of `20261207120000_refuse_repeat_invoices.sql` lists any.
- **Wrong type.** If you read an invoice as a packing slip, or the other way round, the review says so and offers to switch before anything is saved.

A made-up example: on invoice 1001 from Sample Screen Printing, garments at $10.00 and $20.00, each with $5.00 of logos, become costs of $15.00 and $25.00, and the $30.00 set-up fee goes to department 10.

**Vendor line matches.** When you confirm with *Remember* ticked, the match is saved in `apparel.vendor_aliases`. The key is the vendor's part number without any size suffix (`2400_4X` is `2400`), plus colour, size and design, because one part number covers every size and colour and the same blank shirt can carry different designs. Vendor names ignore punctuation and endings like Inc., and sizes are spelled one way (`LG` is `L`, `4X` is `4XL`), so a match learned from a packing slip works on the invoice too. The next document from that vendor shows those lines as *Known match*. **Admin → Documents → Vendor line matches** lists and deletes them. Its *Used* column is how many confirmed documents used each match: it goes up by one each time a document is confirmed with that match, and starts again at 1 when a match is corrected to a different item (since 2026-12-02; matches saved before then started at 1). The page saves matches through `apparel.record_vendor_matches`, after the document itself is saved. If that save fails, the document still counts (stock received or costs set), and the orange message after saving says the matches weren't saved and why, so those lines may need their items picked again next time (since 2026-12-02; it used to fail silently). The rules live in `supabase/functions/invoice-extract/spread.ts` with copies in `index.html` that must stay identical. The spread test checks that they do (see Tests).

### Documents

**Admin → Documents** lists every packing slip, invoice and other vendor paperwork, filterable by type and searchable by vendor, number or notes. *Show → Not used yet* lists packing slips and invoices that haven't been received or applied and carry nothing (no stock, costs, set-up fees or report), such as a read left part way: read them or delete them. Each row says what the document did: *Received, 3 lines*, *Costs set on 2 items, set-up $45.00*, or *Not received yet*. **Open** shows the file through a short-lived link, plus any costs the invoice set. **Read** appears on a packing slip or invoice that hasn't been used yet and takes it to the Receive tab. **Edit** fixes the details, including type and set-up fees, without undoing what it already did. On an invoice with a saved coding report, changing its total, set-up fees or type asks first, because that report has to be made again (see *Invoice coding reports*). **Delete** undoes what it did (since 2026-12-02): it takes back every piece received against it, from reading a packing slip or from *Receive one item* with it attached, and puts back each item's cost from before the invoice, unless that cost has changed since (a newer invoice, *Receive one item* with a cost, or a hand edit), in which case it stays. Its set-up fees leave the chargeback report, its coding report is deleted and those check outs go on the next invoice's report, and its file is removed. Before anything happens it lists all of that and asks. If some of the pieces have already gone out, so that taking them back would leave an item below zero, it isn't deleted (since 2026-12-03): the page says which item, how many are on hand and how many it would take back, and the database refuses it too. If the count is wrong, fix it with Adjust count instead. Check outs keep the cost they were charged at, and vendor line matches are kept. It all runs in `apparel.delete_document`, all or nothing. **Add a document** files paperwork without reading it; an invoice filed this way can carry set-up fees for the report. Files live in a private Storage bucket, so only admins can see them. The manual *Receive one item* form can attach a document too.

### Set-up fees in the chargeback report

**Reports** adds each invoice's set-up fees to department 10, dated by the invoice date, with a *vendor set-up fees* total at the top. Run it for *Last month* for the monthly figure; the CSV has one row per invoice. Department 10 is whichever department has code `10`. Until one exists, the fees show under *Department 10* with a reminder to add it under Admin, Departments. In test mode they go to the test department.

### How the chargeback report and coding reports relate

They answer different questions, so for any one month they won't match. The **chargeback report** counts each check out in the month it happened. A **coding report** counts it on whichever invoice it lands on, which can be later, or split across two invoices. Coding reports also carry **Stock Up**, money spent on stock nobody has taken yet, which no department is charged for until it's checked out. (Reports saved before 2026-12-02 may also have a *Balance to invoice total* under department 10.) Per department they agree once every check out is on an invoice.

To tie them, the chargeback report's **Invoice** column (since 2026-12-02) says which invoice each check out is on, for example *1001*, or *1001 ($240.00) + 1002 ($60.00)* for a split one, or *Not on an invoice yet*. Set-up fee rows show their invoice too. A line under the totals says how much of the period's check outs is already on coding reports and how much isn't yet. The CSV has the same *Invoice* column, last.

### Invoice coding reports

Stock is bought ahead and invoiced as it arrives, and departments are charged later, as items are checked out. So each invoice is coded with the department charges made since the last one, and the report goes to accounting with the invoice.

- **What goes on it.** The invoice's set-up fees go to department 10. Then what's still to charge on check outs, oldest first, at the cost charged when each was checked out. If those don't fill the invoice, the rest is **Stock Up**. If there's more than fits, the check out at the edge is **split** (since 2026-12-02): the invoice charges as much of it as it has room for, marked *Part of a $300.00 check out*, and the rest of it goes first on the next invoice, ahead of the newer ones that carry over. So one big check out never holds the others up, and department 10 gets only set-up fees. The lines always add up to the invoice total.
- **Reports saved before 2026-12-02** took whole check outs only, and may show a *Balance to invoice total* under department 10 for the gap the last one left. They read as they did.
- **When.** Right after *Update N item costs* on an invoice, the report opens as a preview. *Save report* puts those charges on that invoice, so no part of a check out is charged twice. **Admin → Documents → Report** on any invoice row opens it again, or makes one for an invoice that was only filed. The invoice needs a total.
- **What accounting gets.** A summary by department code, with Stock Up as its own line, then the detail under each code: date, who checked it out, item, quantity, cost. The vendor and invoice number are at the top. *Print or save as PDF* uses the browser's print dialog, and *Download CSV* has one row per check out plus the set-up, balance and Stock Up rows. A split check out's row says *Check out (part)*, and the last column, *Check out total*, has the whole check out.
- **Fixing one.** *Delete report* puts what it charged back in line for the next invoice's report; make it again afterwards if needed. A check out on a saved report, even only part of it, can't be undone or edited until that report is deleted (the database refuses the undo too). Which reports charged what is in `apparel.coding_report_lines`. Deleting the invoice deletes its report too.
- **Changing a coded invoice.** A saved report keeps the total and set-up fees it was made with, so while it exists the invoice's total, set-up fees and type can't change; the database refuses (since 2026-12-02). Changing one under *Edit*, or applying the invoice again with different figures, asks first, then deletes the report, saves the change and opens a new report as a preview; *Save report* keeps it. The new one may differ from the old, so tell accounting if they already had it. Vendor, invoice number, date and notes edit freely: the report always shows the current ones.
- **The first report** takes every check out recorded so far.

The arithmetic is in `apparel.coding_report(invoice, save)`, which returns the same JSON for a preview and a saved report.

### Setup

1. Run `supabase/migrations/20261104120000_packing_slips_and_invoice_costs.sql` and then `supabase/migrations/20261110120000_invoice_coding_reports.sql` in the SQL Editor. Earlier setups also needed `20261027200000_vendor_aliases.sql`. (This was the first-time set-up. Both are long since run on the live project; don't run either again. The packing slip file would put back a receive that allows the same slip twice and invoice costs that let an older invoice overwrite a newer one: if it is run by mistake, run `20261202120000_block_repeat_packing_slips.sql` and then `20261202150000_keep_newer_invoice_costs.sql` straight after.)
2. The Claude key is a function secret, set once and never in the page:

   ```bash
   supabase secrets set ANTHROPIC_API_KEY_APPAREL=sk-ant-...
   ```

3. Deploy the function, and redeploy whenever anything in `supabase/functions/invoice-extract/` changes:

   ```bash
   supabase functions deploy invoice-extract --no-verify-jwt
   ```

4. Push `index.html` and `testing/` to `main`.

The function uses Claude Opus 5.5 and typically costs a few cents per document. Only active admins can call it. It only reads files from the private `apparel-invoices` bucket and writes nothing itself. Files over 20 MB are rejected with a clear message. So is a HEIC photo, in the rare case the browser couldn't convert it: set the iPhone camera to *Most compatible* or upload a PDF.

## Test product and test mode

For trying the app out, or checking a new feature, without touching real numbers. Test items and departments are kept out of check out, receiving, inventory, labels, recent activity and reports; they only show in the Admin lists (Items, Departments), with a *Test* tag. The starting set is **Test Product** in S, M and L (`TEST-S`, `TEST-M`, `TEST-L`), with a reorder point of 2 so the low-stock flag can be tried too, and **Test Department** (code `TEST`).

**Admin → Test mode → Turn on test mode** switches every screen over to test data, and only test data, until you turn it off (the orange bar at the top has a *Turn off* button), sign out or close the tab. It is admin-only and applies to that browser tab only. In test mode:

- **Receive** lists only test items. Documents uploaded are saved as test documents, and reading one matches lines to test items only. Try the two samples, linked from Admin → Test mode and the Receive tab. Read `testing/test-packing-slip.pdf` as a packing slip: S 4, M 6 and L 1 come back, with L showing *Ordered 2*, so 11 pieces are received. Read `testing/test-invoice.pdf` as an invoice: each size gets a new cost of $11.50, which is $10.00 plus $1.50 of screen print. The $12.00 set-up fee goes to the test department in the report, $9.50 freight stays out of cost, and the totals match $159.50. Each read costs a few cents.
- **Print labels** lists only test items, so you can print a test QR label and scan it on **Check out**.
- **Inventory**, **Recent activity**, **Reports** and **Admin → Documents** show only test data. A test report's CSV is named `TEST-apparel-chargebacks-…`.
- **Check out** offers only test departments and fills in Test Department on every item, whatever your own department is, so a test checkout touches nothing real.

Outside test mode, real reports, inventory totals and low-stock counts never include test data. The pick lists and department dropdowns (including the Reports department filter and a user's department) never offer test records, and checkout users never see them (scanning a test label tells them it is a test label).

**Anything you add while test mode is on is a test record**: items (including one item per size), departments and documents. Anything added outside test mode is real. The flag is only set when a record is created, so a real item or department with history can never be hidden from reports later.

**View as a Check Out user** (Admin → Test mode) shows an admin the app exactly as Check Out users see it: only the Check out and Inventory tabs, no costs or totals, no *Checked out by* picker and no Recent activity. It always runs in test mode, so check outs made this way are test data, charged to the test department. The orange bar says *Viewing as a Check Out user*. **Back to admin** returns to Admin → Test mode with test mode still on, and *Turn off* ends both. Like test mode, it lasts for that browser tab only and ends on sign out. Only the page changes: the database still treats you as an admin, so this checks what Check Out users see, not their database permissions. To check those as well, sign in with a real login whose role is Checkout.

**Clear test activity** (Admin → Test mode) deletes every test transaction, test document (with its file), test cost change and test vendor match, and sets the test items' cost back to $0.00, so the next round of testing starts from zero. Test departments are kept for next time; delete extra ones by hand (deactivate, then delete) after clearing. Real data is not touched.

Setup, once, in this order:

1. Run `supabase/migrations/20261102120000_test_product.sql` in the SQL Editor (adds the test flags for items and invoices, and the Test Product).
2. Run `supabase/migrations/20261102180000_test_employee_department.sql` the same way (adds the test flags, Test Department and Test Employee; only Test Department is used now).
3. Redeploy the invoice reader, which keeps test and real items apart:

   ```bash
   supabase functions deploy invoice-extract --no-verify-jwt
   ```

4. Push `index.html` and `testing/` to `main`.

## Low-stock emails

When a stock change takes an item from above its reorder point to at or below it (the moment the Inventory tab starts flagging it **Low**), every active admin gets an email from the app's Gmail account. It lists the item, size, SKU, how many are left and the reorder point, with a link to the app. A check out that takes several items down at once sends one email listing them all. An item that stays low doesn't email again straight away: it has to be restocked above its reorder point and drop again, or wait for its weekly reminder (below). Check outs, count adjustments and undoing a receipt can all set it off. Adding items, changing a reorder point and reactivating an item never do, and inactive items and items with no reorder point (see "Side inventory") never email. To stop someone's emails, make them a checkout user or deactivate them (Admin → Users). An item with stock in overflow emails earlier, when its rack runs low: see "Overflow" below.

### Reminders and Also low stock

- **Also low stock.** Every low-stock email ends with a list of everything else that is Low or needs a Refill right now, with when each was last emailed, so one email shows all that needs attention. Test emails list only test items, and real emails only real ones.
- **Weekly reminders.** An item still Low (or still needing a Refill) a week after the last email about it is emailed again as a **Reminder**, and again each week until it is restocked above its reorder point (or brought over from overflow). Items marked *On order* are left out for 3 weeks (see "On order" below). The check runs at **7 am Pacific, Monday to Friday**. "A week" goes by calendar day: an item emailed on a Monday is reminded about the next Monday morning; one emailed on a Saturday waits for the Monday after next. An item that is Low but was never emailed (its reorder point was raised, or it was low before the emails started) is reminded about at the next morning check, so the first morning after setup may list several.
- **Test items** get no scheduled reminders, since they sit at Low after *Clear test activity*. To try one, see step 5 of the setup below.

How it works: Supabase's scheduler (the `pg_cron` extension) runs `apparel.queue_low_stock_reminders()` at 14:00 and 15:00 UTC every day, and it only acts when that is 7 am on a weekday in Pacific time, which covers both summer and winter time. It queues a row in `apparel.low_stock_alerts` with `reminder = true` for each item due, then calls the email function the same way the triggers do, so reminders are retried and recorded like any other alert. The email function also asks `apparel.low_stock_items()` for what else is low; if that fails, the alert still goes out without the list.

Setup, once, in this order:

1. **Turn on pg_cron.** Supabase dashboard → **Database → Extensions**, search for `pg_cron` and switch it on. It's free, and the other app on the project doesn't notice it.
2. **SQL.** Run `supabase/migrations/20261204120000_low_stock_reminders.sql` in the SQL Editor. The result should say *Morning reminder check is scheduled*. If it says pg_cron is off, do step 1 and run the file again.
3. **Function.**

   ```bash
   supabase functions deploy low-stock-alert --no-verify-jwt
   ```

4. Nothing to push: the page doesn't change.
5. **Try it.** Turn on test mode and click **Clear test activity**. Receive 5 of Test Product M, then check 3 out. The **[TEST] Low stock** email lists Test Product M at the top and, under *Also low stock right now*, the other test sizes at 0. Then in the SQL Editor run `select apparel.queue_low_stock_reminders(p_test => true);` (it should return 1): a **[TEST] Reminder** email about Test Product M arrives within a minute. Clear test activity afterwards.

To see the morning check's last few runs: `select status, return_message, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'apparel-low-stock-reminders') order by start_time desc limit 10;`. To stop reminders: `select cron.unschedule('apparel-low-stock-reminders');` (running the SQL file again starts them).

Test items email only the admin who made the change, with **[TEST]** at the start of the subject, so the whole thing can be tried in test mode without bothering anyone else. Clearing test activity never emails.

How it works: triggers on `apparel.transactions` queue a row in `apparel.low_stock_alerts` for each item that crossed its reorder point, then call the `low-stock-alert` Edge Function through `pg_net`. The function sends what is queued and records on each row whether it was sent (and to whom), failed (with the error) or skipped. A failed email is tried again the next time an item drops, up to 5 tries within a day. A check out never fails because of an email problem. The call from the database carries nothing, and the function only sends what is already queued, so it needs no login and is deployed with `--no-verify-jwt`. The function's address is written into the SQL file; if the app ever moves to another Supabase project, change it there and run the file again.

Setup, once, in this order:

1. **Gmail account.** Create a Gmail account just for the app (for example `rexiusapparel@gmail.com`). Turn on 2-Step Verification (Google Account → Security), then create an app password at <https://myaccount.google.com/apppasswords> and name it something like "Rexius Apparel". Google shows it once, as four groups of four letters.
2. **Secrets.** From the repo folder, with the real address and app password (the spaces in the password are fine):

   ```bash
   supabase secrets set GMAIL_ADDRESS_APPAREL=your-apparel-address@gmail.com GMAIL_APP_PASSWORD_APPAREL="xxxx xxxx xxxx xxxx"
   ```

3. **SQL.** Run `supabase/migrations/20261102210000_low_stock_alerts.sql` in the SQL Editor. Its first statement turns on the `pg_net` extension; if that statement fails, turn on **pg_net** under Database → Extensions and run the file again.
4. **Function.**

   ```bash
   supabase functions deploy low-stock-alert --no-verify-jwt
   ```

5. **Try it.** Turn on test mode and click **Clear test activity**, so the test items start at 0. Receive 5 of one Test Product size, then check 3 of them out. That takes it to 2, its reorder point, and a **[TEST]** email should reach you within a minute (look in Spam the first time). Clear test activity afterwards.

The emails cost nothing: Gmail is free and the function's few calls a day are well inside the Supabase plan. Changing the Gmail account's password, or turning off its 2-Step Verification, cancels the app password. The emails then stop (the rows show *failed*) until you create a new app password and set it again with `supabase secrets set GMAIL_APP_PASSWORD_APPAREL="..."`; no redeploy is needed. To link the emails to a different address than the live app, set the optional `APPAREL_APP_URL` secret.

**Checking on them in the app.** Admins see an orange **Low-stock emails aren't going out** note at the top of the Inventory tab when the latest real alert failed (or sat queued for half an hour without being sent). The note says since when and gives Gmail's reason, and when that reason is a rejected login it says the app password needs replacing. It goes away as soon as an email goes out again. The **Low-stock emails** button at the top of Inventory lists the newest 30 alerts (test ones in test mode): when, which item, whether it was a new Low, a Refill or a Reminder, and whether it was sent and to whom, or why not. It reads `apparel.low_stock_alerts`, which admins could already read, so it needed no SQL.

If an email doesn't arrive:

- Supabase dashboard → **Edge Functions → low-stock-alert → Logs** shows each call and any Gmail error.
- In the SQL Editor, the latest alerts and what happened to each:

  ```sql
  select id, created_at, status, attempts, on_hand, reorder_threshold, sent_to, error
  from apparel.low_stock_alerts order by id desc limit 20;
  ```

  *sent* means Gmail accepted it, so look in Spam. *failed* shows the error; "Username and Password not accepted" means the app password is wrong or was cancelled. *skipped* means there was nobody to send it to. A row still *pending* means the function was never reached or stopped before sending. Check that it's deployed and the secrets are set, then look at what the database got back (kept for 6 hours):

  ```sql
  select id, status_code, content, error_msg, created from net._http_response order by id desc limit 10;
  ```

## Overflow

For an item with far more stock than the rack needs. The extra goes in a box in the overflow area, and the app keeps counting it.

An item's **on hand** number is still everything Rexius has: rack and overflow together. Overflow is a second number beside it, and what's on the rack is the difference. Moving stock between the two is not a receive, a check out or an adjustment, so costs, chargeback reports and invoice coding reports don't change.

- **Moving stock.** Admins have an **Overflow** button on each row of the Inventory tab. Pick *Rack to overflow* or *Overflow back to the rack*, enter how many, and optionally note where the box is (e.g. "Box 3, top shelf"). The app refuses to move more than is there. The window lists the item's last five moves.
- **What Inventory shows.** An item with overflow has a second line under its count: *8 on rack · 48 in overflow (Box 3, top shelf)*. Everyone sees it, checkout users included. The *Show* filter has **In overflow** and **Refill from overflow**.
- **Refill.** When the rack is at or below the item's reorder point and overflow has some, the item is tagged **Refill**, and it counts in the orange number on the Inventory tab. Bring some over and the tag goes away. There is one reorder point per item, used for both checks.
- **Low** still means time to reorder: rack and overflow together are at or below the reorder point.
- **Emails.** A check out that takes the rack down to the reorder point, while overflow still has some, sends admins a **Refill from overflow** email in place of the low-stock one, with the rack and overflow counts. When the total reaches the reorder point the usual low-stock email goes out, and says how many of those are in overflow. Moving stock into overflow never emails.
- **Receiving** always goes to the rack. Move the extra to overflow afterwards if there's too much.
- **Check outs** come off the rack. If stock ever drops below the overflow number (someone took from a box, or a count was adjusted down), the app cuts overflow to match and records why.
- **Counting.** *Adjust* asks for the count on the rack when the item has overflow, and leaves the overflow number alone. If a box's count is wrong, bring the difference back to the rack with *Overflow*, then *Adjust* the rack.
- **Test mode** works the same on the Test Product, and *Clear test activity* deletes its overflow moves.

How it works: `apparel.overflow_moves` holds one row per move (`qty` positive into overflow, negative back to the rack), written only by `apparel.move_overflow()`, which is admin-only. `apparel.inventory` adds `overflow`, `on_rack`, `refill` and `overflow_location` to each item. `apparel.low_stock_alerts.kind` is `low` or `refill`.

Setup, once, in this order:

1. Run `supabase/migrations/20261123120000_overflow.sql` in the SQL Editor.
2. Deploy the email function, which adds the refill wording:

   ```bash
   supabase functions deploy low-stock-alert --no-verify-jwt
   ```

3. Push `index.html` to `main`.
4. **Try it.** Turn on test mode and click **Clear test activity**. Receive 10 of one Test Product size, then use **Overflow** on the Inventory tab to move 6 to overflow: the row shows *4 on rack · 6 in overflow*. Check 2 out. The rack is now at 2, its reorder point, so the row is tagged **Refill** and a **[TEST] Refill from overflow** email reaches you within a minute. Clear test activity afterwards.

## On order

Once an item has been reordered, an admin can mark it **On order** so the weekly low-stock reminders stop asking about it.

- **Marking it.** Low items have a **Mark ordered** button on the Inventory tab. Add a note if it helps (e.g. "due Dec 10"). When other sizes or colours of the same product are Low too, a tick box (on by default) marks them in one go, since one order usually covers them. The row then shows an **On order** tag and *On order since Dec 2 · due Dec 10* under the count, for everyone. *Show → On order* lists just those.
- **What it changes.** The item still shows **Low**, but the orange numbers (on the Inventory tab, its button, and Side inventory) leave it out, since there's nothing left to do. Reminders skip it for **3 weeks** from the day it was marked. After that they come back weekly, saying *on order since …*, in case the order went astray. Every low-stock email that lists it says it's on order. The first email when an item drops to Low isn't affected.
- **Coming off.** The mark comes off by itself when a receive (*Receive one item* or a packing slip) takes the item above its reorder point. A partial delivery that leaves it Low keeps the mark. Count adjustments never take it off. An item with no reorder point loses it on any receive. To take it off by hand, click its **On order** button, then **Not on order any more** (the same tick box can do the other sizes on order too). **Save note** changes the note and keeps the date.

How it works: `apparel.items.on_order_at` (null means not on order), `on_order_note` and `on_order_by`, set only through `apparel.set_on_order()`, which is admin-only. The `tx_clear_on_order` trigger on `apparel.transactions` clears them. `apparel.queue_low_stock_reminders()` skips an item whose `on_order_at` is less than 21 Pacific calendar days ago.

Setup, once, in this order:

1. Run `supabase/migrations/20261205120000_on_order.sql` in the SQL Editor. The result should say `true`.
2. Deploy the email function, which adds the *on order since* wording:

   ```bash
   supabase functions deploy low-stock-alert --no-verify-jwt
   ```

3. Push `index.html` to `main`.
4. **Try it.** Turn on test mode and click **Clear test activity**. Receive 5 of Test Product M and check 3 out, so it's Low. Click **Mark ordered** on it, leave the tick box for S and L on, and save: all three show **On order**. In the SQL Editor, `select apparel.queue_low_stock_reminders(p_test => true);` returns 0, since they're on order. Receive 1 of Test Product M (3 on hand, above its reorder point of 2): its mark comes off, and S and L keep theirs. Clear test activity afterwards.

## Side inventory

For items that aren't kept stocked all the time: they're reordered when someone needs one, and a little lead time is fine. The Fleet Services shirts were the first; one-offs and odd items can go here too. Two separate settings on each item, under **Admin → Items → Edit** (and on *Add one item per colour and size*):

- **No reorder point.** Leave *Reorder when at or below* blank. The item is ordered as needed: it's never flagged **Low** or **Refill**, never counts in the orange number on the Inventory tab, and never sends a low-stock email. Inventory and Admin → Items show *As needed* in the reorder column, and a grey **Out** tag when it reaches 0. Setting the reorder point to 0 isn't the same: 0 still flags **Low** once the item runs out.
- **Side inventory.** Tick *Side inventory*. The Inventory tab gets a **Main inventory / Side inventory** switch at the top (shown once anything is in side inventory). Main, where it opens, leaves side items out; Side lists only them, with the same search, filters, Adjust and Overflow buttons. The figures at the top count only the list shown. A side item that does have a reorder point can still go Low: the orange number on the Side inventory button says how many need attention. In *Pick from list* on Check out (and the item search on Receive), side products come last, under a *Side inventory* heading. Admin → Items tags them **Side**.

Everything else treats a side item like any other: scanning its label, receiving, reading packing slips and invoices, costs, chargeback reports and invoice coding reports.

- **A whole product at once.** When editing one size, tick *Also use this reorder point and side inventory setting for the rest of …* to set every size and colour with the same name the same way.
- **Fleet Services.** The SQL moved every item with "Fleet Service" in its name to side inventory and blanked its reorder point, the first time it ran. Running it again leaves items as they are.

How it works: `apparel.items.side` (true for side inventory) and `apparel.items.reorder_threshold`, which can now be null. In `apparel.inventory`, `low_stock` is null for an item with no reorder point and `refill` is false; `side` is on the end. The low-stock trigger needed no change, since a blank reorder point never matches its "at or below" test.

Setup, once, in this order:

1. Run `supabase/migrations/20261124120000_side_inventory.sql` in the SQL Editor. Its results list the items now in side inventory, with a blank reorder point.
2. Push `index.html` to `main`.
3. **Try it.** Open Inventory: Fleet Services is gone from the main list and under **Side inventory**, with *As needed* in the reorder column. In *Pick from list* on Check out, it's at the bottom under *Side inventory*.

## Check out by department

A check out records only the item, the quantity and the department it is charged to. Who it was for isn't asked: every check out already records who did it, and that person can say who it was for if it ever matters. Reports, recent activity and invoice coding reports show *Checked out by* where they used to show the employee.

- **Your department is filled in.** Each user has their own department, set by an admin under **Admin → Users → Department** (or when adding the user). Every item you scan or pick starts on it.
- **Change it per item.** Each item in the cart has its own *Charge to* dropdown, for picking up for someone in another department. Scanning the same item again adds to the line still on your department, so one vest for Parks and one for your own crew stay on separate lines. Moving a line onto a department that already has that item joins the two.
- **No department set.** If your account has no department (or it was deactivated), an orange note says so, each item starts on *Choose a department*, and Confirm stays off until every item has one.
- **Test mode** fills in Test Department instead.
- **The database checks the department too** (since 2026-12-03). It refuses a check out charged to an inactive department, a real item charged to a test department, or a test item charged to a real one, and says which. If one line is refused, nothing in that check out is recorded. The same goes for changing the department with **Edit** later; editing who it's for or the notes still works when its department has since been made inactive. Rows added in the SQL Editor aren't checked. How it works: `apparel.tx_checkout_department()`, a trigger before each new transaction and each department change.
- **Summary before confirming.** Once anything is in the cart, the bottom of Check out shows a **Summary**: every item and quantity, grouped under the department it's charged to, with anything still missing a department flagged in orange. **Make changes** scrolls back up to the items, which flash, so quantities and departments can be fixed before confirming. Admins also see the dollar amount per department; checkout users see item counts. Prices in the cart and the Summary come from the latest stock counts, which reload when Check out is opened and when you come back to the app with items in the cart, so a cost changed meanwhile (by an invoice, say) shows up.
- **Confirmation note.** After *Confirm checkout* succeeds, a **✓ Checked out** note shows the same summary with the time (and the notes, and for admins the total). It stays until *Done* is tapped, so there's no doubt it went through. Its dollar amounts are what the database actually charged for each line, which is the item's cost at the moment it was saved. It tells checkout users to ask an admin if anything is wrong, and admins to use Edit or Undo in Recent activity.
- **Admins can check out for someone else.** Admins see a *Checked out by* dropdown at the top of the cart, starting on themselves. Picking another active user records the check out as theirs and fills in their department; lines still on the previous person's department follow, and lines changed by hand stay put. It goes back to the admin after each check out. Checkout users don't see it, and the database refuses a check out they record under anyone else's name.
- **Who entered it.** Every check out also records who actually entered it (`transactions.entered_by`, set from the login and never changed). When it isn't the person it's for, Recent activity and Reports show *entered by* under the name.
- **Fixing a check out later.** Admins have an **Edit** button on check outs in Recent activity and in Reports (for older ones, run the report for that date range). It changes who it's for, the department and the notes; picking a person fills in their department. Quantity isn't edited there: undo and check out again. A check out on a saved invoice coding report can't be edited until that report is deleted.
- **The old employees are deleted.** The Employees screen and the employee search are gone, and `supabase/migrations/20261118150000_drop_employees.sql` deleted the `apparel.employees` table and the employee names on earlier check outs. The check outs themselves are untouched. The notes field is still there for anything worth recording, and it now shows in recent activity.

Setup, once, in this order:

1. Run `supabase/migrations/20261118120000_checkout_by_department.sql` in the SQL Editor.
2. Deploy the user-management function, which now saves each user's department:

   ```bash
   supabase functions deploy admin-users --no-verify-jwt
   ```

3. Push `index.html` to `main`.
4. Under **Admin → Users**, give everyone a department with the **Department** button, yourself included.
5. Run `supabase/migrations/20261118150000_drop_employees.sql` in the SQL Editor to delete the old employees. This can't be undone.

### Never more than on hand

A check out can't take an item below zero.

- **Adding.** Scanning, picking or tapping **+** stops at what's on hand, with a message saying how many there are. Every line of the same item counts together, whatever department it's charged to, and overflow counts as on hand.
- **When counts change meanwhile.** If someone else checks the same item out first, the line shows *only N on hand* in orange, a note above **Confirm checkout** names the item, and Confirm stays off until the quantity is lowered or the line removed.
- **The database checks too.** Whatever the page shows, the database refuses a check out that would take an item below zero, so two people can't both take the last one. The whole check out is refused, nothing is recorded, the message names the item, and the page fetches fresh counts so the short line shows.
- **The count is wrong.** If someone has the item in hand but the app says there are none, the count is off: an admin fixes it with **Adjust count** on Inventory, and the check out then goes through.
- **Taking stock back is checked too** (since 2026-12-03). **Undo** on a receive (or on an adjustment that added stock) in Recent activity, and **Delete** on a packing slip under Admin → Documents, are refused when some of that stock has already gone out, so it would leave the item below zero. The page says so before asking, naming the item, how many are on hand and how many it would take back; the database refuses it as well, and nothing is removed. Undoing a check out (which puts stock back) is never refused. Clearing test activity still works, since it removes an item's whole history and leaves it at zero. If the count is wrong, fix it with **Adjust count** instead.
- **Not checked.** Rows added or removed in the SQL Editor (no login), and adjusting a count down, which sets the count you give it. The check query at the bottom of `20261203120000_no_checkout_below_zero.sql` lists any items below zero.

How it works: `apparel.tx_checkout_stock()`, a trigger before each new transaction. For a signed-in app user's check out it waits its turn on that item, adds up the item's stock (including earlier lines of the same save) and raises an error if the check out would leave less than zero. `apparel.tx_delete_stock()` runs after each removal of transactions by a signed-in person: for every item that lost stock, it waits the same turn and raises an error if what's left is below zero, which undoes the whole removal (for a document, the whole delete).

Setup, once, in this order: run `supabase/migrations/20261203120000_no_checkout_below_zero.sql` in the SQL Editor, then push `index.html`. For taking stock back: run `supabase/migrations/20261203170000_no_delete_below_zero.sql`, then push `index.html`.

## Colours

Each colour of a product is its own item, just like each size: its own SKU, QR label, count, reorder point and cost. `apparel.items.color` (optional) is what groups them.

- **Picking an item.** *Pick from list* on Check out, and the item search on Receive, show one block per product (items with the same name). Under it is a row of size buttons for each colour, each with its on-hand count (orange at 0). A product with one item per colour, like a one-size beanie, shows a single row of colour buttons instead. Search matches every word typed against name, colour, size, SKU and category, so `grey beanie` or `vest orange xl` both work. Scanning a label is unchanged.
- **Adding items.** **Admin → Items → Add one item per colour and size** makes every combination at once, with SKUs `<prefix>-<COLOUR>-<SIZE>` (e.g. `RX-BN-GREY-OS`), or `<prefix>-<SIZE>` with no colours. It shows how many items it will make before you save. *Add item* and *Edit* have a Colour box that suggests colours already in use. Keep the name identical across colours so they group.
- **Where it shows.** Items are named "Beanie – Grey – OS" everywhere one appears: the cart, Inventory, recent activity, reports and their CSVs (in the Item column), low-stock emails and vendor matches. **Coding reports are the exception:** they show the name and size without the colour, so two colours of one product read the same there. Admin → Items has its own Colour column, and labels print the size large with the colour smaller beside it.
- **Reading documents.** The document reader is given each item's colour and only matches a line when the colour agrees.
- **Colours already in names.** The SQL moved a colour at the start or end of a name into the field ("Black Beanie", "Beanie - Grey" and "Beanie (Grey)" all become Beanie + colour), and its last query lists every item with a colour. Fix any it got wrong under Admin → Items → Edit.

Setup, once, in this order: run `supabase/migrations/20261118190000_item_colors.sql` in the SQL Editor, deploy the reader with `supabase functions deploy invoice-extract --no-verify-jwt`, then push `index.html`.

## Finding and counting items on Inventory

The Inventory list is in product order: each product's sizes are together, in size order, and low sizes are tagged **Low** where they sit. The box at the top counts them, and **Show → Low stock only** lists just those.

- **Jump to.** The first box above the list names every product shown (e.g. *Safety Vest Class 3 – High-Vis Yellow*). Pick one and the page scrolls to it and marks its sizes in green for a few seconds. Nothing is hidden, so the whole list is still there to scroll. It follows the other filters and the Main / Side switch. Everyone has it.
- **Search** still narrows the list to what matches, for when that's easier.
- **Sort by a column.** Click a column heading (Item, Size, SKU, On hand, Reorder at, Unit cost, Counted) to sort the list by it: the first click puts the smallest first (↑), the second the largest first (↓), and the third goes back to product order (↕). So *On hand* ↑ lists everything from the emptiest up, and ↓ shows where the most stock is sitting. Rows that tie stay in product order, and items with no reorder point ("As needed") go last under *Reorder at* either way. Sorting works with Search, Category and Show, so searching "hoodie" and sorting by On hand shows just the hoodies from lowest to highest. While the list is sorted a product's sizes are no longer together, so Jump to scrolls to the first of them and marks the rest wherever they are. The sort lasts until the page is reloaded.
- **Last counted** (admins). The *Counted* column shows the day each item was last counted with Adjust count, or *Never*. Sort by it (↑) to put never-counted and longest-ago items first, which makes a good list for a regular count. The Adjust count window says when the item was last counted and by whom. Every save is a count, even when the number matches what the app had: it changes nothing else, and the message says *no change*. Counts from before 2026-12-06 that matched weren't recorded, so an item counted then without a change shows its last *change* instead, or *Never*.
- **Scan to adjust** (admins). The button at the top of Inventory opens the camera. Point it at an item's QR label and the **Adjust count** window opens for that item, ready to type the count. Save, then point at the next label. The change is worked out by the database from the count at the moment you save, holding off any check out on another device until it's saved (`apparel.record_count()`), and the message says when the count had changed since the window opened. Holding the same label in view after saving doesn't reopen it, so step away from it for a few seconds to count it again (or use its Adjust button). **Done scanning** turns the camera off, and so does leaving the Inventory tab. Test mode works the same way, with test labels only.
- **The reason is optional.** Leave it blank for a plain recount or a first count, and the count saves straight away. Type one when something unusual happened (damaged, found in a truck) so the history explains it. Adjust fills in the last reason you typed until you leave or reload the page, so a run of counts with the same cause only needs it once; clear the box to go back to none.

Setup for *Last counted*, once, in this order: run `supabase/migrations/20261206120000_record_counts.sql` in the SQL Editor (its result shows how many items have a count date already and how many have never been counted), then push `index.html`.

### Recent activity

Under the Inventory list, admins see the three newest stock changes. **Show earlier activity** opens the rest (the newest 60 in all) and **Hide earlier activity** closes it again. It starts closed each time the app is opened, and stays the way you left it while you undo or edit entries.

## Employee Apparel Program

Each year Rexius offers employees a set of branded office and field wear, and extra stock is ordered for fill-ins and late starters. The **Employee Apparel** tab (admins only) keeps an inventory of that stock and a record of every piece given out. It is a separate inventory: the high-vis items, check outs, chargeback reports, invoice coding reports, invoice costs and low-stock emails never see it, and nothing here changes them.

**How a program year runs** (as the owner described it, 2026-12-14). Employees order in the online store against a yearly credit. One order then goes to the vendor for everything employees ordered plus some extras. When it arrives, all of it goes into stock here, and each employee's pieces are then given out from stock. Every piece is charged to the department of the employee who receives it, extras given out later included. That holds even for the few employees who ordered beyond their credit and paid the difference in the store: the vendor's invoice is paid in full either way, and accounting credits the employee's payment to their department. So a give-out only has to record which department a piece went to.

This is stages 1 and 2 of three. Stage 2 (2026-12-14) reads the vendor's packing slips and invoices under Add items when each year's stock arrives, the way Receive does for high-vis. An invoice's coding report for accounting was added the same day. Still to come: stage 3, which ties in the 2027 program's orders with a tracker for who is to get what.

### What it keeps

- **Items.** One item per vendor style number, colour, size and program year, made as you count (see Program years, below). Each has one count, a product name and a **Cost**: what a department is charged when the item is given out. The cost can wait until you know it, and reading an invoice sets it. *Show → Missing a cost* lists items in stock without one.
  - Items also had an **Employee price**, the rounded price an employee pays, until 2026-12-14. It was taken off the page with the *Employee pays* give-out, because nothing uses it. Prices already typed are still in the database (`program_items.employee_price`), and nothing in the page shows or changes them.
- **Give-outs.** Who received it (a typed name and their department), which item, how many, how it was charged and at what price.

It doesn't record which box or shelf a piece is in (since 2026-12-10; the first version did, for a few hours).

### Program years

Leftovers from several years' programs sit in stock together, so every item belongs to a program year, and the same garment in two years is two items (since 2026-12-14; before that the year was only a label).

- **What an item is.** A style number, colour, size and program year. Three Sample Polos (ZZ100), Navy, M left from 2025 and ten more from the 2027 order are two items: each has its own count and its own cost, so the 2027 invoice doesn't change what the 2025 leftovers cost. An item with no year is its own item too.
- **Show program year**, at the top of the tab, appears once any item has a year. Choose a year and Inventory, the Give out list and the Give-outs list show only that year, so in 2027 you can work with just the 2027 program. *All years* shows everything, and *No year* the items that haven't been given one. The choice is remembered on that device.
- **Add to program year**, at the top of Add items, is the year everything typed or read below goes into: lines you add, a packing slip's pieces and an invoice's costs. It starts on the year being shown, or the newest one there is. Leave it blank only for leftovers whose year you don't know. Changing it moves every line still waiting: each becomes that year's item, or a new item there.
- **Older first.** The Give out list puts the oldest year at the top and shows each item's year, so leftovers go out before newer stock. Items with no year count as the oldest.
- **Giving the items you already have a year.** **Edit** one, type its program year and tick *Also use this name, year and cost for the other items with style …*: every colour and size of that style in the same year (or with no year) moves with it.
- **Two items can't be the same style, colour, size and year.** Edit says so when a change of year would land an item on one that's already there. They aren't merged: leave them as two, or fix the counts with **Adjust**.

### Add items

**Employee Apparel → Add items.** It is for leftovers as you count through them and for new stock as it arrives (it was called Count stock for an hour on 2026-12-10). The panel at the top reads a packing slip or invoice: see the next section.

1. Check **Add to program year** at the top (Program years, above). Then add one line for each style, colour and size: style number, product name, colour, size, how many and, if you know it, **Cost each**. Press Enter or **Add line**. The style, name, colour and cost stay filled in, so the next size only needs its size and count. A style number used before fills in its name and a likely cost, and suggests its colours.
2. **Add to stock.** Save as often as you like, for example after each box.

- **It adds.** Saving adds what's listed to each item's count, so the same item turning up in a second box is just added again. A line for an item already in stock says how many it is being added to.
- **Saved once.** The button locks while saving, and each save carries its own id, so a second tap or a retry after a lost connection adds nothing more. The page says so when that happens.
- **The same item twice in one list** is added to the line already there, and the page says so.
- **Cost each** is optional, and saves going back to **Edit** every item afterwards (since 2026-12-14). It is what a department is charged for one piece. Leave it blank and the item is made with no cost, to be set later by an invoice or by Edit.
  - **It fills itself in from the style.** An item that already has a cost shows that cost. Otherwise the box takes the nearest thing it knows about that style number: the same colour and size in another program year, then the same size in another colour, then the same colour, then any item of the style. Lines typed above and not yet saved count too, so a cost typed for M is there for L. The line under the boxes says which item the cost came from.
  - **It is only a starting point.** Colours can differ and bigger sizes usually cost more, so type over it for the 2XL, and that cost is then the suggestion for the 3XL. Clear the box for no cost.
  - **Each line shows what it will set.** A line that sets a cost says *Cost $18.50* under its name. Typing a different cost for an item that already has one changes that item's cost when you save, and the line says *Cost $17.00, was $16.50*. Adding more of an item without touching its cost changes nothing.
  - A packing slip under review has no Cost each box: its invoice sets the costs.
- **New items** are tagged *New item* until saved. Style numbers are stored in capitals, and an item is found by its style number, colour and size, whatever the capitals, in the program year being added to. The same garment in another year doesn't count: the line is a new item for this year, and the total under the list says which year.
- **Lines not yet saved are kept** if the page reloads (a phone that put the tab to sleep), until they're saved, started over or you sign out. The app won't update itself to a new version in the middle of them.
- **A wrong count** is put right with **Adjust** on the Inventory list, not by adding again.

A made-up example: one box holds Sample Polo (style ZZ100), Navy, 4 in M and 2 in L, and 4 Sample Fleece (ZZ200) in XL. That is three lines and 10 pieces. A later box with 3 more Navy M polos is one line, and the app then has 7. With costs: type $16.50 on the M line and the L line offers $16.50 too; a 2XL would offer it as well, and you'd type $18.50 over it.

### Packing slips and invoices

**Employee Apparel → Add items → Read a packing slip or invoice**, for when a program's order arrives. Choose which it is, then take a photo of it (on a phone or tablet) or choose a scan, photo or PDF and press **Read file**. Reading takes 20 to 60 seconds and costs a few cents. Nothing is recorded until you have checked it and saved.

**A packing slip adds stock**, all of it: employees' own orders and the extras alike go into stock, and the orders are given out from there (Give out).

1. The slip's lines appear in the *What to add* list, each showing how many the slip lists. The same style, colour and size printed more than once (once per person, say) is added up into one line.
2. Each line is filled in with what the slip lists (since later on 2026-12-14; at first every line started blank). Change a number only when what arrived differs from the slip, a short box say. The total under the list says how many are going into stock out of how many the slip lists. A box left empty stops the save until it has a number.
3. Check the vendor, order number and date, then **Receive … into stock**.

- **Fixing a line.** **Edit** changes its style number, name, colour or size. A line tagged *Check* is one the reader wasn't sure of, and *Needs details* means it couldn't find a style number or name: edit or remove it. A style number, colour and size already in Employee Apparel for the program year being added to is that item; anything else is tagged *New item* and is made in that year when you save. The review names the year.
- **A line with 0** (nothing of it arrived) still makes its item, with nothing on hand.
- **Saved once.** The button locks while saving and the slip carries its own id, so a second tap or a retry after a lost connection adds nothing more. The database refuses a slip that has already been received.
- **The same order again.** A second slip with the same vendor and order number asks *Receive it again?* first. Say yes only for a real second box.
- **Costs.** A packing slip never sets a cost or a price.

**An invoice sets Cost**, which is what a department is charged. It adds no stock. It sets the cost of the items in the program year being added to and no other year's, and the review names the year.

1. The review lists each garment line with its quantity, garment price, share of the logo charges and the **new cost** (garment plus logos), next to the cost the item has now. Logo charges (embroidery, screen printing) are spread equally over the pieces; untick the box to leave them out. Change any cost by typing over it, or tick **Skip** to leave an item's cost alone.
2. Check the vendor, invoice number, date, total and set-up fees. The line under the table adds everything up and says whether it matches the invoice total.
3. **Set the cost of … items.**

- **Set-up fees** (digitizing, screens) are never part of an item's cost. They are kept on the invoice, with freight and tax.
- **An item billed on more than one line** gets one cost: the average, weighted by quantity.
- **An item not counted yet** is made, with nothing on hand.
- **An older invoice doesn't undo a newer one.** A cost set by an invoice with a later date is kept, and the note afterwards says which.
- **The same invoice twice** (same vendor and invoice number) is refused. To replace one with a corrected copy, delete the first under Paperwork.

**The wrong type.** If you chose invoice and the paper is a packing slip, or the other way round, the review says so and offers to switch without reading it again.

**Giving up.** **Discard** (or **Start over** while a slip is open) deletes the uploaded file; nothing was recorded from it. If a read fails, **Try again** or **Delete the file**. A review left open is kept through a page reload, like typed lines.

**Employee Apparel → Paperwork** lists every packing slip and invoice read here, with what each did. **Open** shows the file, and for an invoice the costs it set. **Read** reads one that was uploaded and never used. **Delete** removes the document and its file and takes back what it did: a packing slip's pieces come out of stock, and an invoice's costs go back to what they were, unless changed since. It says what will happen before asking, and it refuses to delete a slip when some of what it added has already gone out (fix the counts with Adjust instead).

The reader has been built without a real program packing slip or invoice to hand (2026-12-14), from how the high-vis paperwork looks. It doesn't remember vendor wording between documents the way Receive does. Expect to adjust it when the first real paperwork arrives.

A made-up example: the slip for order TEST-0002 lists Sample Polo (ZZ100) Navy, 5 in M and 4 in L, and one Sample Fleece (ZZ200) Grey XL. All 10 pieces go into stock, and the ones employees ordered are given out from there. The invoice bills the polos at $14.00, the fleece at $30.00, embroidery at $2.50 a piece and a $35.00 digitizing fee: the polos' cost becomes $16.50, the fleece's $32.50, and the $35.00 stays on the invoice.

### Invoice coding reports

Accounting codes a program invoice when it arrives, by department, the way it codes a high-vis one. **Employee Apparel → Paperwork → Report** on an invoice makes its coding report (since 2026-12-14). It works like the high-vis report (Invoice coding reports, above), on the program's own invoices and give-outs: neither report ever sees the other's.

- **What goes on it.** The invoice's set-up fees go to department 10. Then what's still to charge on give-outs charged to a department, oldest first, at the price recorded on each (the item's cost, unless one was typed). What they don't fill is **Stock Up**: the extras kept for new hires and events. The amounts add up to the invoice total exactly. Freight and tax are part of the total, so they end up in Stock Up or under the give-outs, as on a high-vis report.
- **When to make it.** After the order's pieces have been given out, which is usually within days of the invoice arriving. The report opens as a preview; **Save report** puts those give-outs on that invoice, so none is charged twice. A piece given out after the report is saved goes on the next program invoice's report, and its value sits in Stock Up until then.
- **More than fits.** If the give-outs waiting come to more than the invoice has room for, the one at the edge is split, marked *Part of a $… give-out*, and the rest of it goes first on the next invoice's report. A note says how much carries over.
- **What isn't on it.** A *No charge* give-out charges no department, so it is never on a report. Neither is one recorded as *Employee pays* before that choice was taken off Give out (2026-12-14): to put one on a report, undo it under Give-outs and record it again.
- **What accounting gets.** A summary by department code with Stock Up as its own line, then the detail under each code: date, who it was given to, item, quantity, cost. *Print or save as PDF* uses the browser's print dialog. *Download CSV* has one row per give-out plus the set-up and Stock Up rows.
- **Fixing one.** *Delete report* puts what it charged back in line; make it again afterwards. A give-out on a saved report can't be undone until the report is deleted, and the app says so. Deleting the invoice deletes its report too, and says so first.
- **The invoice needs its total.** The review asks before saving an invoice without one, because a saved invoice's figures can't be changed: to add a total later, delete the invoice and read it again.
- **The first report** takes every department give-out recorded so far, including leftovers from earlier years given out before it.

A made-up example: invoice TEST-0002 is for $228.00 with a $35.00 set-up fee. Three Sample Polos at $16.50 went to someone in department 20 and one Sample Fleece at $32.50 to someone in department 10. The report shows department 10 at $67.50 (the fleece plus the set-up fee), department 20 at $49.50 and Stock Up at $111.00.

The arithmetic is in `apparel.program_coding_report(document, save)`, which returns the same JSON for a preview and a saved report. Reports and their lines are in `apparel.program_coding_reports` and `apparel.program_coding_report_lines`; the page can read them and nothing else.

### Give out

**Employee Apparel → Give out**, or **Give out** on an item in the Inventory list.

1. Type who received it and pick their department. A name used before fills in its department.
2. Choose how it's charged. It starts on **Charge a department**, the usual case:
   - **Charge a department**: each item at its cost, to the department you pick (it starts on the recipient's). Use it even when the employee paid for part of their order.
   - **No charge**: nothing is charged, and a reason is needed (a replacement for a damaged one, say).

   There was an *Employee pays* choice until 2026-12-14. It was taken off because every piece is charged to a department, and a give-out recorded that way never reached an invoice's coding report. Ones recorded before still show under Give-outs (*Charge → Employee pays* finds them).
3. Find each item and set how many. The list shows the program year chosen at the top of the tab, oldest year first, with each item's year.
4. **Record give-out.**

- **Prices** fill in from the item for the charge type chosen, and can be changed for this give-out. Switching the charge type swaps them, except any you typed. An item with no price yet asks for one.
- **Never more than there are.** The page stops at what's on hand, and the database refuses a give-out that would take more, so a count can't go below zero. If the count is wrong, fix it with Adjust first.
- **Saved once.** The button locks while saving, and each give-out carries its own id, so a second tap or a retry after a lost connection records nothing more. The note afterwards shows what the database recorded.
- **Fixing one.** **Give-outs → Undo** deletes the give-out and puts the pieces back into stock. Record it again if needed. One that is on a saved invoice coding report can't be undone until that report is deleted.

### Give-outs and the CSV for accounting

**Employee Apparel → Give-outs** lists them for a date range (it opens on this year), with totals for what employees pay and what departments are charged. Filter by charge type or search by name, item or style number; with a program year chosen at the top of the tab, only that year's items are listed. **Download CSV** saves what's listed, one row per item given out: date, recipient, their department code and name, charge type, the department charged (code and name), style number, item, colour, size, program year, quantity, unit price, total, notes and who entered it. A test file is named `TEST-employee-apparel-give-outs-…`.

### Inventory

**Employee Apparel → Inventory** lists each item with its program year, how many are on hand and its cost, with pieces, items and value at cost at the top. With a program year chosen at the top of the tab, the list and the totals are for that year.

- **Adjust** sets an item's count to what is actually there, with an optional reason. The database works out the difference from the count at that moment, so saving it twice changes nothing. It also shows when the item was last counted. To add more, use Add items instead.
- **Edit** changes an item's details and cost, and holds its photo (Photos, below). A tick box copies the name, year and cost to every other colour and size of the same style number in the same program year. An item with none left can be hidden; counting some again brings it back.

### Photos

An item can have a small picture, shown beside its name in the Inventory list, in the Give out list and on the lines being given out (since 2026-12-16).

- **One photo covers a style number and colour**: every size and every program year of it, including ones added later. So a photo added to the Navy Sample Polo in M shows on the Navy L too, and on next year's.
- **A colour with no photo borrows one.** Until the Black polo has its own photo it shows another colour's photo of the same style, **faded**, so there is something to recognise the garment by. The colour is always written beside it. A style with no photo at all shows an empty box.
- **Adding one.** Open the item's **Edit** (tapping an empty box in the Inventory list opens it too). Under **Photo**, **Choose a picture** takes a file, such as the vendor's picture of the garment with the logo on it, and **Take a photo** uses the phone's camera. The photo is saved as soon as you choose it, without pressing *Save changes*. **Replace** and **Remove photo** are in the same place, and removing asks first.
- **Seeing it larger.** Tap a picture in the Inventory list or on a give-out line. The larger view says when the picture is borrowed from another colour.
- **Pictures are made small before they are sent**: at most 600 pixels on the long side, about 50 KB, so lists stay quick on a phone. Nothing is cropped: a wide picture stays wide and is fitted whole into the box, on white.
- **Who can see a photo.** A photo opens for anyone who has its exact link, without signing in (the owner, 2026-12-16), which is what lets a phone keep its own copy instead of fetching it every time. Each link is a long random name that can't be guessed, and only admins can add, replace or remove a photo. So don't use a picture that shouldn't be seen outside the company. Packing slips and invoices are not affected: they stay private.
- **Photos are not in the daily backup** (Backups, below). A lost one is added again from the vendor's picture or the camera.
- Photos appear nowhere else: not on give-out records, CSVs or coding reports. High-vis items have none yet.

### Test mode

Test mode has its own items, give-outs, paperwork and photos, kept apart from the real ones, and give-outs there use test departments. Anything counted or read while test mode is on is a test record, and a document is read against the test items only. Two made-up samples are linked from the read panel in test mode: `testing/test-program-packing-slip.pdf` and `testing/test-program-invoice.pdf`. **Inventory → Clear Employee Apparel test data** (shown in test mode) deletes every test item, give-out, packing slip, invoice and photo here, with their files. *Clear test activity* under Admin doesn't touch them.

### How it works

- `apparel.program_items` (unique by style number, colour, size and program year on each side of test mode, with no year counting as a year of its own), `apparel.program_moves` (every stock change: `count` for stock counted in, `receive` for a packing slip, `adjust`, `give_out`; an item's count is the sum) and `apparel.program_give_outs`. The page reads counts from the `apparel.program_stock` view, one row per item.
- Only active admins can read any of it. From the page they can edit an item's details and nothing else: stock and give-outs change only through `apparel.program_add_stock()`, `apparel.program_set_count()`, `apparel.program_give_out()`, `apparel.program_undo_give_out()` and `apparel.program_clear_test()`, which are admin-only and wait their turn on each item, so two saves on one item go one at a time.
- A line sent to `program_add_stock()`, `program_receive_slip()` or `program_apply_invoice()` names an item by its id, or by style number, colour, size and `program_year`, which finds the item in that year or makes it there. `apparel.program_line_year()` reads the year and refuses anything that isn't one.
- A new item's line may carry `unit_cost`, which `program_add_stock()` gives the item it makes. It never changes the cost of an item that exists: the page saves a cost typed for one of those as an edit of the item, after the pieces are in.
- `program_add_stock()` and `program_give_out()` each take a request id made by the page. One they have seen before changes nothing and returns the first save.
- `program_give_out()` works out the price when none is sent (employee price or cost, by charge type; the page no longer sends the employee type, but the database still takes it), checks the departments are active and on the right side of test mode, and returns the rows it saved.
- The `items.program` column from the first design (`highvis` on every item) is not used: program stock is in its own tables, not in `apparel.items`.
- **Paperwork** (since 2026-12-14). `apparel.program_documents` holds each packing slip and invoice (its file is in the private `apparel-invoices` bucket under `program/`, beside the high-vis documents, which are in `apparel.invoices`). The page can add a document's row and nothing else. `apparel.program_receive_slip()` adds a slip's stock as `receive` moves tied to the document; `apparel.program_apply_invoice()` sets `program_items.unit_cost` and logs each change in `apparel.program_cost_updates`; `apparel.program_delete_document()` takes either back, with a preview first. Each takes a request id, so the same save sent twice is one save, and a document can be used once. Vendors compare with `apparel.norm_vendor` and invoice numbers with `apparel.invoice_no_key`, the same as high-vis.
- **The reader** is the `program-extract` Edge Function: the program's own copy of `invoice-extract`, so nothing about reading high-vis paperwork changed. It is given the program's items for that side of test mode, each style number, colour and size once whatever years it is in, and returns one line per garment, colour and size with the manufacturer's style number. It says which garment a line is, and the page picks that garment's item in the program year being added to. It is told never to return people's names, and uses `invoice-extract/spread.ts` to spread logo charges. It writes nothing. It uses Claude Opus 5.5 and the same `ANTHROPIC_API_KEY_APPAREL` secret, and only active admins can call it.
- **Photos** (since 2026-12-16). `apparel.item_photos` holds one row per scope, style number and colour on each side of test mode: `scope` is `program` here, and `hivis` is kept for high-vis, which is meant to use the same table, bucket and functions. The files are in the `apparel-photos` bucket, under `program/` (test ones under `program/test/`), each with a random name. The bucket is public, which in Supabase means a file is served to anyone with its exact link; listing, adding, replacing and removing are for admins only, through policies that name this bucket. The page shrinks a picture, uploads it under a new name, then calls `apparel.set_item_photo()`, which records it and returns the old file's path for the page to delete; a save that fails takes its file back. `apparel.remove_item_photo()` and `apparel.clear_test_item_photos()` return paths the same way, because only the page can delete a file. A new name every time means a replaced photo is never shown from a phone's old copy. When Edit changes an item's style number or colour and no other item still has the old ones, a trigger on `program_items` moves the photo to the new ones, unless they already have one. Borrowing another colour's photo happens in the page only (`progPhoto()`).
- **The first two SQL files.** `20261210120000_employee_apparel_program.sql` made the tables with stock kept by box. `20261210180000_employee_apparel_no_boxes.sql`, the same day, deleted the boxes and keeps each item's count as it was. The second is safe to re-run. Once it has run, the first stops with an error if run again and changes nothing, so a new database needs both, in order, once.

### Setup

Once, in this order:

1. Run `supabase/migrations/20261210120000_employee_apparel_program.sql` in the SQL Editor (done on 2026-12-10; don't run it again). The result is one row: `boxes 0, items 0, give_outs 0`.
2. Run `supabase/migrations/20261210180000_employee_apparel_no_boxes.sql`. The result is one row starting `boxes_table_still_there false`, then how many items, pieces and give-outs there are.
3. Push `index.html`. Nothing to deploy. (Until both files have run, the tab shows a note saying which to run.)
4. **Try it.** Turn on test mode. Under **Employee Apparel → Add items**, add style `ZZ100`, *Sample Polo*, *Navy*, size M, 3, and press **Add to stock**. Inventory shows 3 on hand. Add 2 more the same way and it shows 5; **Adjust** it back to 3. Click **Give out** on it, type a name, pick Test Department, leave *Charge a department*, type a price of 25 and record it: Inventory shows 2, and Give-outs lists it. Undo it there and Inventory is back to 3. Then **Inventory → Clear Employee Apparel test data**.

For packing slips and invoices (stage 2), once, in this order:

1. Run `supabase/migrations/20261214120000_employee_apparel_paperwork.sql` in the SQL Editor. The result is one row: `documents_table true, cost_updates_table true`, then how many documents there are (0 the first time). Safe to re-run.
2. Deploy the reader, and redeploy whenever anything in `supabase/functions/program-extract/` or `supabase/functions/invoice-extract/spread.ts` changes:
   ```bash
   supabase functions deploy program-extract --no-verify-jwt
   ```
   It needs no new secret: it uses `ANTHROPIC_API_KEY_APPAREL`, already set for `invoice-extract`.
3. Push `index.html`. (Until the SQL file has run, Add items shows a note saying so in place of the read panel, and the rest of the tab works as before.)
4. **Try it.** Turn on test mode and open **Employee Apparel → Add items**. Download the sample packing slip from the link in the read panel, choose it and press **Read file**. Three lines appear, filled in with 5, 4 and 1 from the slip. Press **Receive 10 pieces into stock**: Inventory shows 5 and 4 Sample Polos and 1 Sample Fleece. Then read the sample invoice as *An invoice*: the review shows a new cost of $16.50 on each polo and $32.50 on the fleece, set-up fees of $35.00, and totals matching $228.00. Press **Set the cost of 3 items**, and Inventory shows those costs. **Paperwork** lists both; delete the packing slip there and the 10 pieces come back out. Then **Inventory → Clear Employee Apparel test data**.

For program years, once, in this order:

1. Run `supabase/migrations/20261214230000_employee_apparel_program_year.sql` in the SQL Editor. The result is one row: `year_in_identity true`, then how many items there are and how many have no year yet. It changes no items. Safe to re-run.
2. Deploy the reader again, so it lists each garment once however many years it is in:
   ```bash
   supabase functions deploy program-extract --no-verify-jwt
   ```
3. Push `index.html`.
4. **Try it.** Turn on test mode and open **Employee Apparel → Add items**. Type `2025` in *Add to program year*, add style `ZZ100`, *Sample Polo*, *Navy*, size M, 3, and press **Add to stock**. Change the year to `2027` and add the same polo again, 10 this time: the line is tagged *New item*, and the total says *program year 2027*. **Add to stock**. Inventory shows two rows, 3 from 2025 and 10 from 2027, and *Show program year* has appeared at the top: choose 2027 and only the 10 show. Back on *All years*, open **Give out** and click in *Find an item*: the 2025 polo is listed above the 2027 one. Then **Inventory → Clear Employee Apparel test data**.

For photos, once, in this order:

1. Run `supabase/migrations/20261216120000_item_photos.sql` in the SQL Editor. The result is one row: `photos_open_by_link true`, `admin_only_rules 4`, and `photos 0`. Safe to re-run. There is no function to deploy.
2. Push `index.html`. Until the SQL file has run, the page simply shows no pictures.
3. **Try it.** Turn on test mode and add style `ZZ100`, *Sample Polo*, *Navy*, size M and size L, then *Black*, size M, under **Add items**. On the Inventory list tap the empty box beside the Navy M, choose any picture under **Photo**, and close Edit: the Navy M and L both show it, and the Black M shows it faded. Tap a picture to see it larger. Open **Give out** and click in *Find an item*: the pictures are there too. Then **Inventory → Clear Employee Apparel test data**, which removes the test photo with the rest.

For invoice coding reports, once, in this order:

1. Run `supabase/migrations/20261214200000_employee_apparel_coding_reports.sql` in the SQL Editor. The result is one row: `reports_table true, report_lines_table true`, then how many reports there are (0 the first time). Safe to re-run.
2. Push `index.html`. Nothing to deploy. (Until the file has run, invoices under Paperwork have no Report button, and the rest works as before.)
3. **Try it.** In test mode, read the sample packing slip and receive all 10 pieces, then read the sample invoice and set the 3 costs. Give out 3 Sample Polos to a made-up name in Test Department, left on *Charge a department*. Under **Paperwork**, click **Report** on the invoice: the preview shows set-up fees of $35.00 under department 10, $49.50 under the test department's code and Stock Up of $143.50, adding up to $228.00. **Save report**, then try **Print or save as PDF** and **Download CSV**. Then **Inventory → Clear Employee Apparel test data**.

## Backups

Stock isn't stored as a number anywhere: it is the sum of every row in `apparel.transactions`. So the database backup is what protects the counts, the costs and the chargeback history.

- **What there is.** Supabase backs the whole project database up once a day and keeps the last several days. Checked on 2026-11-27: seven daily backups were listed, the newest from that morning's run.
- **Where to look.** Supabase dashboard → the project → **Database** → **Backups** → **Scheduled backups**. Each backup has a **Restore** button. Worth a glance now and then to see the newest one is from the last day.
- **What a restore loses.** Everything since that backup was taken, so up to a day of check outs, receives and adjustments. Write down what was done since (Inventory → Recent activity, if the app still opens) before restoring, and enter it again afterwards.
- **A restore covers the whole project, not just this app.** The project is shared with another app, and **Restore** takes its data back to the same moment too. Don't press it for an apparel problem without agreeing it with whoever runs the other app. For getting back something deleted by mistake, **Restore to new project** on the same page makes a separate copy to look in and copy rows out of, and leaves the live project alone.
- **Item photos are not in the backup either.** They are files in the `apparel-photos` Storage bucket. Losing one loses nothing but the picture: add it again from the item's Edit.
- **Scanned documents are not in the backup.** The packing slip and invoice files live in the `apparel-invoices` Storage bucket, and Supabase's page says so itself: storage objects are not included. A deleted file is gone for good. Stock, costs and coding reports don't need the files (everything read from them is saved in the database), but keep the paper or the vendor's email for anything accounting may ask to see again.
- **The code and the SQL files** are in this repository on GitHub, which is its own copy. A database built from nothing but these files has the starting items and no history.

## Tests

None of these touch the live Supabase project.

GitHub also runs all four by itself on every push and pull request, and shows a green tick or a red cross beside the commit (the **Tests** job, `.github/workflows/tests.yml`). Click the mark to see which test failed.

- **Document reading, email wording and Rexius sign-in** (plain Node, nothing to install):
  - `node supabase/functions/invoice-extract/spread.test.ts`. It also checks that the page's copy of the matching keys in `index.html` gives the same answers as `spread.ts` (since 2026-12-02): the same size table, the same patterns in each function, and the same result for tens of thousands of combinations of sample part numbers, sizes, colours, designs and vendor names. If it fails, it names the first differences; make the two copies identical again. It finds the page's copy by its first line, `// Matching keys. Same rules as supabase/functions/invoice-extract/spread.ts`, so keep that line.
  - `node supabase/functions/low-stock-alert/message.test.ts`
  - `node supabase/functions/_shared/rexius.test.ts` (Rexius sign-in: reading the Rexius app's answer, who may sign in, which login a new user gets)
- **Database rules** (`testing/sql/`). The first time, run `npm install` inside `testing/sql`; after that, `node testing/sql/run.test.mjs`. It ends with `all … SQL tests passed`.
  - `harness.mjs` builds the whole database in memory the way a new project is set up: `sql_history/apparel_schema_public.sql`, then every file in `supabase/migrations/` in date order. Supabase's own parts (logins, storage, the call to the email function) are stood in for. So a new SQL file is tested just by being in the folder, and a file that breaks the build fails every test.
  - `run.test.mjs` checks what each kind of user can and can't do, that a check out is charged at the item's current cost, that packing slips add stock and invoices set cost, when low-stock and refill alerts are queued, overflow moves, and that coding reports add up to the invoice total, split the check out at the edge, and never charge any part of a check out twice. It also checks the Employee Apparel Program: only admins can see it, counted stock adds to each item and the same save is added once, Adjust sets a count, a give-out charges the right price and never takes more than there are, the same give-out is saved once, taking the boxes out kept every count, and none of it reaches high-vis stock or emails.
  - One-off data fixes that need a real sign-in (`20261125120000_safety_vests_to_50.sql`) are left out; the list is at the top of `harness.mjs`.
- **Old SQL files run again by mistake.** The tests also pin down what happens: most stop with an error and change nothing (since 2026-12-05 that includes `20261124120000_side_inventory.sql`, `20261204120000_low_stock_reminders.sql` and, since 2026-12-06, `20261205120000_on_order.sql`). The exceptions run without an error and put back an older version: `20261110120000_invoice_coding_reports.sql` breaks coding reports, `20261118120000_checkout_by_department.sql` puts back whole-check-out reports that would charge everything again, and `20261202190000_delete_document_undoes_it.sql` makes the delete preview miss a report's check outs. Running `20261202210000_split_checkouts_across_coding_reports.sql` again repairs all three. Each has a warning at the top.

## Day to day

- **Check out** — scan labels (or pick from the list), set quantities, check the summary, confirm. Each item is charged to your own department unless you pick another in its *Charge to* dropdown.
- **Receive** — read a packing slip to add what arrived, and read the invoice when it comes to set costs. *Receive one item* is there for anything else; typing a unit cost there also updates the item's current cost, which future checkouts are charged at. The box starts filled with the current cost; left as it is, the cost isn't touched.
- **Inventory** — on-hand counts, product by product, with low stock tagged, and how much of each is on the rack or boxed in overflow. Items ordered as needed (Fleet Services, one-offs) are under *Side inventory*. Admins can adjust counts after a physical check (*Scan to adjust* is quickest), move stock to and from overflow, and undo mistaken transactions.
- **Reports** — chargebacks by department for any date range, including vendor set-up fees under department 10, with CSV download. Any range works, however long: Supabase sends at most 1,000 rows per request (its *Max rows* setting, shared with the other app, so leave it at 1,000), and the report keeps asking, 1,000 at a time, until it has every check out (since 2026-12-02).
- **Employee Apparel** (admins) — the yearly program's stock, with a record of who each piece was given to and how it was charged. Separate from everything above. See "Employee Apparel Program".
- **Display** — the half-circle button in the top bar picks Auto (follows the phone or computer's own light/dark setting), Light or Dark. Each device remembers its own choice. Printed labels are always black on white. Colours live as variables at the top of the `<style>` block, light first and then the dark overrides; a new screen should use those variables rather than fixed colours so it works in both.
