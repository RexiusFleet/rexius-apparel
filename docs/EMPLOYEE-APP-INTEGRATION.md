# Rexius employee app integration readiness

This is a source-based inventory for the planned move to sign-in through the
Rexius employee app. It does not approve a design, change production access,
or authorize work in the employee app. The future employee app should become
the source of employee identity and application entitlements. Its design,
delivery date, owner, and interfaces are not recorded in this repository.

## Current boundary

Rexius Apparel owns the `apparel` schema, the `apparel-invoices` bucket,
and three functions: `admin-users`, `invoice-extract`, and
`low-stock-alert`. It shares the Supabase project with Rexius Recruiter by
design. Its ordinary application access is separated through schema-specific
grants, row-level security, functions, and Storage policies.

The app currently manages its own users through `admin-users`. A usable
membership row in `apparel.app_users` has either the `admin` or
`checkout` role. An active checkout user may record their own checkouts.
An active admin manages users, stock, costs, invoices, and reports.

The shared Supabase project still has project-wide boundaries. Its
administrators, service-role credential, Auth settings, backups, and bill
cover both Rexius applications. This document does not change those
boundaries.

## What the employee app would need to provide

These are transition requirements to design and approve. They are not
implemented contracts.

| Need | Current apparel dependency | Decision still needed |
| --- | --- | --- |
| Stable person identity | An app-user row links a Supabase Auth user to a role and department | Canonical employee identifier and how it maps to a Supabase user |
| Active employment and offboarding | An admin activates or deactivates an app-user row | Authoritative employment status, propagation timing, and emergency access removal |
| Apparel entitlement | `admin` and `checkout` drive database access | Which employee-app roles or permissions grant each apparel role |
| Department | A checkout records its department at the time of issue | Source of department assignments and whether the employee app may update the default only |
| User administration | `admin-users` creates and manages app logins | Whether the employee app replaces, limits, or retires this function |
| Authentication assurance | The app currently uses Supabase email and password | Required sign-in and second-factor policy for apparel users |

## Safe transition sequence

1. Record the approved employee identifier, entitlement vocabulary, and
   assurance requirement in both applications.
2. Build a migration path that links existing app-user rows to the approved
   identifier without changing access until each link is verified.
3. Keep `apparel.app_users` as the database enforcement source during a
   temporary bridge, with an explicit process for reconciling a changed or
   removed employee entitlement.
4. Exercise the bridge with invented accounts and the SQL policy suite.
5. Move one controlled group only after the employee-app contract, hosted
   Auth settings, and rollback path are approved.
6. Retire direct apparel login administration only after the replacement
   entitlement path is operating.

## Guardrails for future work

- A migration must preserve the boundary between `apparel` and
  `recruiting`. It must not change project-wide Auth, service-role, backup,
  or API settings as a side effect.
- Database policies remain the access control. A page or employee-app screen
  does not replace row-level security or transaction rules.
- Tests use invented people, departments, stock, and invoices. Employee
  identifiers, financial records, and authentication artifacts do not belong
  in this repository.
- A change to accounting authority, transaction history, department charging,
  invoice handling, or employment data needs the relevant accounting, IT, and
  product approval before it is built.
