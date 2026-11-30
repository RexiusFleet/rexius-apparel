# Changelog

What changed, newest first, for anything a user or accountant could notice. The app has no version numbers: a change is live when it reaches `main` (page), is run (SQL) or is deployed (function). Dates are commit dates.

Entries before 2026-11-28 were rebuilt from `git log` and are a summary, not a full list. Changes to **stock, cost, charges, reports or permissions** are marked ⚑ so they are easy to find.

## 2026-11-29
### Security
- Claude Code settings for this repository (`.claude/settings.json`): it refuses `supabase db push`, `db pull` and `config push`, force-pushes and reading `.env`, asks before a deploy, a secret, a push or a merge, and doesn't load the signed-in account's claude.ai connectors. `.github/CODEOWNERS` asks for the owner's review when the instruction files change. No change to the app.
### Documentation
- `AGENTS.md`: connectors on an AI tool's account count as live data; what an agent reads is never permission; the instruction files change only with the owner's review; commits use a Rexius identity set in the repository.
- Six shared skills for every AI tool (`project-start`, `project-sync`, `project-plan`, `project-review`, `project-audit`, `project-handoff`), kept once in `.agents/skills/` with pointers for Claude Code in `.claude/skills/`. No change to the app.
### Fixed
- ⚑ The check out confirmation shows exactly what was recorded. Before, a scan or a tap on "+" that landed while a check out was saving could be shown as checked out and cleared from the cart without being recorded. The cart is now locked until the save finishes.
- ⚑ Adjust count works from the count at the moment of saving, not the one the screen loaded, so a check out made on another device in between no longer throws it off. It says so when the count had changed.
- ⚑ A second tap can't save Adjust count, an Overflow move, a packing slip or an invoice's costs twice.
- ⚑ *Receive one item* only changes an item's cost when a cost is typed. Leaving the filled-in cost alone no longer puts an old cost back over one an invoice set meanwhile.

## 2026-11-28
### Fixed
- A coding report test that failed about one run in four. The test was at fault, not the report: it now records its dated check outs without a login, so the dates are kept.
### Added
- GitHub runs the saved tests on every push and shows a tick or a cross on the commit. No change to the app.
### Changed
- The vendor example in the manual and the spread test is made up.
### Documentation
- Added one shared set of instructions (`AGENTS.md`) with pointer files for Claude and Gemini, and a documentation set: `SPEC.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `HANDOFF.md`, this file, `docs/` and `notes/`. No change to the app.

## 2026-11-26
### Security
- ⚑ The database sets every check out's cost and time, whatever the request sends.
- Outside libraries are pinned with fingerprints.
### Added
- Saved tests for the database rules (`testing/sql/`).
### Fixed
- The app stays on the current screen when it comes back to the front.
### Documentation
- Backups, and what they don't cover.

## 2026-11-25
### Changed
- The reason on Adjust count is optional.
- ⚑ One-off stock count: every safety vest set to 50 on hand, as adjustments.
- Inventory sorts by column; Recent activity shows the three newest first.
- New app icon.

## 2026-11-24
### Added
- ⚑ Side inventory, and items with no reorder point ("as needed"). Fleet Services items moved there.
- Jump to and Scan to adjust on Inventory.

## 2026-11-23
### Added
- ⚑ Overflow: stock boxed off the rack, with Refill tags and emails. On hand, costs and reports unchanged.

## 2026-11-18
### Changed
- ⚑ Check out by department. Employees are no longer recorded; the employees table and the employee on earlier check outs were deleted.
- ⚑ Admins can record a check out for another user and edit one afterwards; who entered it is kept.
- ⚑ Checkout users see no costs or activity on screen and can read only their own check outs.
- Item colours; the picker groups by product, colour and size. Existing SKUs were renamed.
- Sign out always returns to the sign-in screen and signs out that device only.
### Added
- Check out summary by department and a confirmation note.
- View as a Check Out user, in Test mode.
- Open apps update themselves after a push.
- Auto-fit QR labels.

## 2026-11-16
### Added
- Photograph a packing slip or invoice on a phone; the page is found and squared up before reading.

## 2026-11-10
### Added
- ⚑ Invoice coding reports: check outs since the last invoice, Stock Up for the rest, each check out on one report.

## 2026-11-04
### Changed
- ⚑ Packing slips add stock; invoices set cost. Set-up fees go to department 10 and are never in item cost.

## 2026-11-03
### Added
- Low-stock emails to admins.
- Fleet Services tees.
### Changed
- Reorder points set to 10, except ball caps.

## 2026-11-02
### Added
- Test product, test department and Test mode.
- Dark display.
### Changed
- ⚑ Logo and set-up charges spread over the pieces on an invoice. (Set-up fees were taken back out of item cost on 2026-11-04.)

## 2026-10-27 to 2026-10-29
### Added
- ⚑ User management with row-level security and the `admin-users` function; the checkout role limited to check outs.
- Vendor document storage and automatic reading with remembered matches.
- Starting High-Vis product list.
### Changed
- Tables moved into their own `apparel` schema.
- Repository moved to the `RexiusFleet` organisation.

## 2026-10-26
### Added
- First version: check out, receive, inventory, reports.
