---
name: project-plan
description: "Prepare an implementation plan for an assignment the user supplies, without implementing it. Covers requirements, affected components, strategy, dependencies, architecture, security, testing, acceptance criteria, risks and unresolved decisions. Use only when the user invokes project-plan by name."
---

# project-plan

Turn the supplied assignment into a plan someone else could carry out. Implement nothing.

## Boundaries

- Do not change the repository: no code, configuration, migrations, dependencies, branches or
  commits. Do not write the plan to a file unless the user asks for one; give it in the reply.
- The repository's own instruction file outranks this skill. A plan that breaks one of its rules
  is wrong; a plan that needs a rule changed says so as an open decision.
- Do not query production services, read secret files, or open real personal or financial
  records to plan. If the plan depends on a fact only production holds, list it as something to
  verify, and say who may verify it.
- Do not decide what is not yours to decide. Product, policy, legal, people and security
  decisions that the project assigns to a person or body go under "unresolved decisions".

## Steps

1. **Understand the assignment.** Restate it in two or three sentences. If it is missing or too
   vague to plan, ask before going further.
2. **Read what it touches.** `AGENTS.md`, the handoff, and the parts of the specification,
   business rules, architecture, data, security and deployment documents the assignment falls
   under. Where the project keeps a history of earlier changes with rules attached, read the
   entries for the features involved.
3. **Read the code.** Find the files, functions, tables, policies, tests and workflows involved.
   Confirm how they work now; do not plan from the documents alone. Note where code and documents
   disagree.
4. **Check current state.** Branch, uncommitted work, and other work in progress that this would
   collide with.
5. **Choose an approach.** Prefer the simplest one that fits the project's conventions. Where
   there is a real choice, name the alternatives and why you set them aside.

## The plan

- **Assignment as understood**, and what is out of scope.
- **Requirements:** stated, and implied by project rules.
- **Affected components:** files, data structures, access rules, integrations, documents.
- **Approach:** ordered steps, each small enough to review, with the files each one touches.
- **Dependencies:** what must exist or be decided first; anything new to install or provision,
  and whether the project allows it.
- **Architecture:** what changes in structure or boundaries, and anything shared with other
  systems that is affected.
- **Security and privacy:** access rules added or changed, where they are enforced, what
  personal data is touched, what is sent outside.
- **Business rules:** any that change, and who approves that.
- **Testing:** existing tests to run, new tests to write, what cannot be tested locally.
- **Release:** the order of steps, manual steps, and how to back out.
- **Acceptance criteria:** observable conditions that mean it is done.
- **Risks:** what could go wrong, how likely, how it would be noticed.
- **Unresolved decisions:** each with who decides it and what the plan assumes meanwhile.
- **Documents to update** when the work is done.

Mark each statement about the current system as verified in the code or assumed. Then stop and
wait for the user to approve, change or reject the plan.
