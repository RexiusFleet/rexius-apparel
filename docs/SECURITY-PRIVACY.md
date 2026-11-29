# Security and privacy

What protects the app as of 2026-11-28, from the code and SQL in this repository. Settings that live only in the Supabase or GitHub dashboards weren't inspected; those are marked **not verified**.

## Signing in

| Topic | Today |
|---|---|
| Method | Email and password, through Supabase Auth |
| Who has a login | Only people an admin adds under Admin → Users (the `admin-users` function creates the login) |
| Self sign-up | None in the app. Whether sign-ups are switched off for the shared project is **not verified**; it doesn't matter for this app's data, because a login without an active `app_users` row can read and do nothing here |
| Company email only | **Not enforced.** Any email address can be added by an admin |
| Two-step sign-in (MFA) | **Not built.** Nothing in the page asks for a second step |
| Forgotten password | An admin resets it and passes on a temporary one, shown once |
| Changing your own password | The Add user screen says they can change it later, but **no screen for that was found** in `index.html` |
| Sessions | Kept in the browser's storage and renewed about hourly, so the app stays signed in on a phone. Sign out ends it on that device only |
| Removing access | Admin → Users → Deactivate. Takes effect at once in the database. The login itself isn't disabled, because the other app may use it |
| Auth emails | None are sent. Don't change the project's Auth Site URL |

Being signed in is not the same as being allowed. Every table checks `apparel.app_users` for an **active** row and its role.

## Who can do what

Enforced in the database (row-level security and functions) unless marked.

| | Not an app user | Checkout | Admin |
|---|---|---|---|
| See items and on-hand counts | No | Yes | Yes |
| See item costs | No | Hidden in the page; **readable in the database** | Yes |
| Record a check out as themselves | No | Yes | Yes |
| Record a check out for someone else | No | No | Yes |
| See check outs | No | Their own only | All |
| Receive, adjust, move overflow | No | No | Yes |
| Add or edit items and departments, change costs | No | No | Yes |
| Read, file and delete vendor documents | No | No | Yes |
| Make, save and delete coding reports | No | No | Yes |
| Edit or delete any transaction | No | No | Yes |
| Run and download reports | No | No (page; and they can read only their own check outs) | Yes |
| Manage users | No | No | Yes, never their own role or active flag |
| See other users' names and roles | No | Yes | Yes |
| Use Test mode | No | No | Yes (page) |

There is one admin role. The person who can receive stock can also change costs, delete transactions and manage users. Splitting those duties would be a new policy; see [ROADMAP.md](../ROADMAP.md).

## Keys and secrets

| Thing | Where it is | Sensitive? |
|---|---|---|
| Supabase address and anon key | In `index.html`, public | No. It grants only what the policies above allow |
| Service-role key | Supabase gives it to Edge Functions only | Yes. Never in the page or the repository |
| `ANTHROPIC_API_KEY_APPAREL` | Function secret | Yes |
| `GMAIL_ADDRESS_APPAREL`, `GMAIL_APP_PASSWORD_APPAREL` | Function secrets | Yes |
| `APPAREL_APP_URL`, `APPAREL_EXTRA_ORIGINS` | Optional function secrets | No |

`.gitignore` keeps `.env` files and the Supabase CLI's local state out of the repository.

## Edge Functions

| Function | Who can call | Check |
|---|---|---|
| `admin-users` | Active admins, from the app's address | Verifies the caller's token itself, then the admin row; uses the service role to manage logins |
| `invoice-extract` | Active admins, from the app's address | Same. Reads one file from the private bucket, sends it to the Claude API, writes nothing |
| `low-stock-alert` | Anyone who knows the address | Trusts nothing in the request; only sends alerts already queued in the database |

All three deploy with the gateway's token check off (`--no-verify-jwt`); the first two do the check themselves.

## What is public

The repository is public and GitHub Pages serves all of it. Anyone on the internet can read the page's code, every SQL file, the Edge Function code, the test files and every document here, including this one. So:

- Nothing confidential goes in the repository. See [AGENTS.md](../AGENTS.md).
- The app's protection is the database's rules, not secrecy about how it works.
- A worked invoice example that looked real (a vendor name, an invoice number and prices) was replaced with made-up ones on 2026-11-28, in the manual, in `spread.test.ts` and in a comment in `spread.ts`. The old text is still in the repository's history.

## Sharing a Supabase project

The project is shared with another Rexius app.

| Shared | Kept apart by |
|---|---|
| Logins (`auth.users`) | Each app has its own list of allowed users; a login for one gets nothing in the other. **One exception:** when a person uses both apps with one login, an apparel admin's *Reset password* changes that login's password for the other app too, and Add user can attach any existing login in the project by its email ([ROADMAP](../ROADMAP.md) 20) |
| Database | This app's own schema, `apparel`, with its own policies and grants |
| File storage | This app's own private bucket, `apparel-invoices`, with policies named for it |
| Service-role key, dashboard access, project settings | **Not kept apart.** Whoever administers the project administers both apps |
| Backups and restore | **Not kept apart.** A restore rolls both apps back (README, Backups) |
| Usage limits and the bill | Shared |

A separate schema keeps tables from colliding. It isn't a security wall against the project's own administrators or a leaked service-role key. Whether the two apps should stay in one project is on the [ROADMAP.md](../ROADMAP.md).

## Personal and confidential information

| What the app holds | Where |
|---|---|
| Staff names, work emails, roles, departments | `app_users`, Supabase Auth |
| Who checked out what, when | `transactions` |
| Item costs and department charges | `items`, `transactions`, `coding_reports` |
| Scans of vendor invoices and packing slips | `apparel-invoices` bucket |

- Documents being read are sent to Anthropic's API by `invoice-extract`. Whether Rexius has approved that use is **not recorded in the repository**.
- Alert emails go to admins' addresses from a dedicated Gmail account and list item names and counts, not costs.
- No retention rule is recorded: nothing is ever purged, and nothing says how long records must be kept.
- Development uses made-up data only. Nobody working on the code needs, or should ask for, the live data.

## Weak points to review

1. No two-step sign-in, and no company-email rule.
2. Checkout users can read item costs from the database.
3. One admin role covers stock, costs, reports and users.
4. Admins can change or delete any transaction, including ones on a saved report, with no record kept.
5. Shared project: one service-role key and one set of administrators for two apps.
6. No change-your-own-password screen was found.
7. `low-stock-alert` is open to any caller. It can't be made to send anything not queued, but it can be called repeatedly.
8. A possibly real vendor name and invoice figures remain in the repository's history.
