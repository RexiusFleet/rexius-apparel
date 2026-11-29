# Architecture

How the app is built as of 2026-11-28. This describes what is in the repository, not earlier plans. Table detail is in [docs/DATA-MODEL.md](docs/DATA-MODEL.md).

## The pieces

```
 Phone or computer browser
 ┌──────────────────────────────┐
 │ index.html (one file)        │◄── GitHub Pages, from the main branch
 │  Supabase client, QR scanner,│◄── two public CDNs, pinned and fingerprinted
 │  QR label maker              │
 └───────┬──────────────┬───────┘
         │ signed-in    │ signed-in admin
         │ requests     │ requests
         ▼              ▼
 ┌───────────────┐  ┌─────────────────────────┐
 │ Supabase       │  │ Edge Functions          │
 │  Auth          │  │  admin-users            │──► Supabase Auth admin
 │  Database      │  │  invoice-extract        │──► Claude API (reads one document)
 │   apparel      │  │  low-stock-alert        │──► Gmail (sends queued alerts)
 │   schema       │  └───────────▲─────────────┘
 │  Storage       │              │ pg_net call after a stock change
 │   apparel-     │──────────────┘
 │   invoices     │
 └───────────────┘
   (project shared with another Rexius app)
```

| Piece | What it is | Files |
|---|---|---|
| Page | One HTML file with its styles and script. No framework, no build step. | `index.html`, `assets/` |
| Hosting | GitHub Pages, serving the repository root from `main` | Repository settings |
| Sign-in | Supabase Auth, email and password | – |
| Database | Postgres in Supabase, `apparel` schema, reached through Supabase's REST API with row-level security | `supabase/migrations/`, `sql_history/` |
| Files | Private bucket `apparel-invoices` for scans of vendor documents, opened through short-lived links | `20261027190000_vendor_invoices.sql` |
| User management | Edge Function, the only place the service-role key is used for logins | `supabase/functions/admin-users/` |
| Document reading | Edge Function that has Claude read a packing slip or invoice and returns lines for review | `supabase/functions/invoice-extract/` |
| Alert emails | Database triggers queue alerts and call an Edge Function that sends them by Gmail | `20261123120000_overflow.sql` (current trigger), `supabase/functions/low-stock-alert/` |

## Where the rules live

The design choice that matters most: **anything that must hold is in the database**, so it holds whatever sends the request.

| Concern | Place |
|---|---|
| Who may do what | Row-level security policies and `apparel.is_member()` / `is_admin()` |
| Stock count | `apparel.inventory` view (sum of transactions) |
| Check out cost and time | Trigger `apparel.tx_cost_handling` |
| Receiving a packing slip, applying invoice costs | `apparel.receive_packing_slip`, `apparel.apply_invoice_costs` |
| Coding reports | `apparel.coding_report` |
| Overflow | `apparel.move_overflow` |
| Alert queue | Trigger `apparel.queue_low_stock_alerts` |
| Logo-charge spreading and vendor matching keys | `invoice-extract/spread.ts`, with the matching keys copied in `index.html` |
| Chargeback report sums | `runReport` in `index.html` (browser) |
| Test-mode separation on screens | `index.html` (`rowInScope`, `scopeToMode`) |
| Hiding costs from checkout users | `index.html` (`admin-only` elements) |
| Blocking changes to a check out on a saved report | `index.html` only |

The last four are the places where the page, not the database, is the only guard.

## How a check out flows

1. The page loads items, departments and the `inventory` view when the screen opens.
2. Scanning a label or picking an item adds a cart line, with the user's department.
3. Confirm sends every line in one insert to `apparel.transactions`.
4. The database checks the policy (active user, recording as themselves unless an admin), sets cost, time and `entered_by`, and saves all lines or none.
5. A trigger checks whether any item crossed its reorder point, queues alerts, and asks `low-stock-alert` to send them after the save commits.
6. The page reloads the counts and shows the confirmation note.

## How a new version reaches people

A commit that changes `index.html` gets a version stamp from the pre-commit hook. Open copies of the page fetch `index.html` every five minutes, compare stamps, and reload when idle (README, Updates reach open apps on their own).

## Logging and monitoring

- Edge Function logs: Supabase dashboard → Edge Functions → the function → Logs.
- Alert emails: the `low_stock_alerts` table records sent, failed and skipped.
- The page logs errors to the browser console and shows them as a message.
- There is no error reporting service, uptime check or usage dashboard.

## Decisions and why

Recorded where they were made: the header comment of each SQL file, the commit messages, and the matching README section. [notes/](notes/README.md) lists them.

| Decision | Why (as recorded) |
|---|---|
| One HTML file, no build | Simple to host and change; the owner deploys by pushing |
| Stock as a sum of transactions | One source of truth; nothing to drift |
| Own `apparel` schema in a shared project | Keeps tables apart from the other app's |
| User management in an Edge Function | So the service-role key never reaches the browser |
| Packing slips and invoices handled apart | What arrived and what it cost come on different papers |
| Set-up fees out of item cost | Keeps the price per piece steady from order to order |
| Check out by department, no employees | Who received an item wasn't needed; who recorded it is kept |
| Database sets check out cost and time | So nobody signed in can record their own cost or date |
| Advisory locks in the alert trigger | Row locks could deadlock with the cost trigger |

Why the Supabase project is shared, and why Gmail rather than another mail service, isn't recorded beyond "free" and "already there".

## Limits and technical debt

- `index.html` is about 2,800 lines in one file; nothing in it has saved tests.
- The matching keys exist twice and must be kept identical by hand.
- Old migrations can't all be re-run safely, and one fails silently (README, Tests).
- `sql_history/` holds superseded files; only `apparel_schema_public.sql` is still used, for building a new database.
- No staging copy. The saved tests run on GitHub on every push, but nothing tests the page, and protection on `main` was chosen but not yet switched on as of 2026-11-28 ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)).
- The function address for alerts is written into a SQL file.
- No offline use.
