---
name: project-audit
description: "Independently audit a repository's implementation and documentation. Compares what the documents claim with what the code does, and evaluates security, architecture, integrations, deployment, testing, ownership and development standards. Produces prioritised findings and recommendations. Read-only. Use only when the user invokes project-audit by name."
---

# project-audit

Examine the whole project, or the area the user names, and report where it is unsound and where
its documents are wrong. Change nothing.

## Boundaries

- Read-only. Do not fix, edit, commit, or open issues or pull requests. Recommend.
- Audit from the repository. Do not query hosted databases or services, call live integrations,
  read secret files (`.env`, key files, credential stores), or open real customer, applicant,
  employee, family or financial records. What can only be confirmed in production or in a
  dashboard goes in the report as "needs checking by someone authorised", with the exact check.
- Running the project's local tests and local-only tooling is allowed where the project says
  they touch nothing outside the machine.
- The repository's own instruction file outranks this skill, and its rules are audit criteria.
- If you find a secret or real personal data in the repository, stop reading it, do not
  reproduce it, and report its location first.
- The findings may be read by anyone if the repository is public. Describe a weakness precisely
  enough to fix; do not write a working exploit. Ask the user where the findings should go
  before writing them to a file.
- Say if you built or documented what you are auditing: the audit is then not independent.

## Steps

1. **Scope.** The whole project unless the user named an area. Say what is in and out.
2. **Read the claims.** `AGENTS.md`, the handoff, and the documents that describe the
   architecture, data model, security, data handling, integrations, testing, deployment and
   operations. List the checkable claims each one makes.
3. **Check claims against the implementation.** For each claim, find the code, schema, policy,
   workflow or configuration that would make it true, and read it. Record: confirmed; false;
   partly true; or cannot be checked from the repository.
4. **Look for what is not claimed.** Behaviour, components, permissions, data flows, scheduled
   jobs, dependencies and manual procedures that exist but are not documented.
5. **Evaluate,** as far as each applies:
   - security: sign-in, authorisation and where it is enforced, secrets handling, input
     handling, dependency sources and pinning, least privilege;
   - privacy and data: what personal data is held and sent out, retention, deletion, logging;
   - architecture: boundaries, coupling, single points of failure, shared infrastructure;
   - integrations: failure modes, retries, idempotency, drift between the two sides;
   - deployment: how a change reaches production, what protects it, rollback;
   - testing: what is covered, what is not, whether tests run automatically and pass now;
   - ownership: who owns each account and system, dependence on one person or machine;
   - development standards: whether the project's own conventions are followed in practice,
     and whether its instruction files are consistent with each other.
6. **Verify.** Confirm each finding by reading the code path or running a local check before
   calling it verified.

## Report

- **Scope, method, and independence.**
- **Summary:** the handful of things that matter most.
- **Findings,** most serious first. For each: severity (critical, high, medium, low); category;
  verified, or suspected with what would confirm it; evidence by file and line; consequence;
  recommendation, and who would have to decide or act.
- **Documentation accuracy:** claims found false or out of date, by document.
- **Undocumented:** from step 4.
- **Needs checking outside the repository:** each check, and who can make it.
- **Sound:** what was examined and found in order.
- **Not examined.**
