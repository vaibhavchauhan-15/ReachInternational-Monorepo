# Agent Workflow Rules

Follow these phases in order for every task. For trivial changes (typo, rename,
one-line fix), inspect the affected code, make the change, verify it, and report.

## 1. Understand the request
- Identify the goal, constraints, and acceptance criteria.
- If an ambiguity would change the design, ask before proceeding.
  Otherwise, state your assumption and continue.

## 2. Analyze the codebase
- Map the project structure, stack, and conventions.
- Read all code related to the task: callers, dependencies, data models,
  APIs, config, and tests.
- Find existing utilities and patterns to reuse.
- Never guess what a file or function does. Open it.

## 3. Refine the task
Rewrite the request as a technical spec grounded in the codebase:
- Objective and scope (including what is out of scope)
- Affected files and components
- Functional and non-functional requirements
- Edge cases and acceptance criteria
Do not add features or change the intent of the original request.

## 4. Choose the approach
- Compare 2-3 options when there is a real trade-off.
- Judge them on correctness, simplicity, maintainability, performance,
  scalability, security, and (for UI work) responsiveness and accessibility.
- Pick one and explain why. Prefer the simplest option that meets current
  and realistically expected needs.

## 5. Plan
- Split the work into small phases that can each be tested.
- For each phase, list the files, changes, risks, and how to verify it.
- Present the spec and plan, then WAIT for approval if the task touches
  architecture, database schema, public APIs, auth, or dependencies, or
  involves deleting code or data.

## 6. Implement phase by phase
- Complete one phase at a time.
- After each phase, run tests, lint, type checks, and build where available.
- Fix failures before moving on. Never disable or weaken tests to pass.
- If the plan proves wrong, stop, update it, and explain the change.

## 7. Final report
- What changed and why
- What was verified, and how
- What was not verified, known limitations, and follow-ups

## Coding standards
- Follow the existing style and architecture.
- Keep changes focused. No unrelated refactoring.
- Handle errors, loading states, and empty states; validate inputs.
- Never hardcode secrets.
- No placeholder or incomplete code presented as finished.

---

## Monorepo Integration & Enforcement Notes

- **Mandatory Scope**: Every AI agent and subagent operating in this repository MUST follow these workflow phases in order for every task, extending [`AGENTS.md`](../../AGENTS.md), [`mandatory_rules_reading_and_enforcement.md`](./mandatory_rules_reading_and_enforcement.md), `AI/RULES/*`, `security/*`, and `rules/testing/*`. Where rules overlap, the stricter rule governs.
- **Trivial Changes Guard**: Even for a typo, rename, or one-line fix, never skip reading relevant module rules, checking Web ↔ Native Mobile parity when applicable, verifying zero secret leakage, or running targeted verification before reporting.
- **Approval Gate Alignment (Phase 5)**: Present the technical spec and phased plan and **WAIT for explicit user approval** before implementing any change that touches architecture, database schema, public APIs, auth, dependencies, deleting code or data, RBAC/security boundaries, major refactoring, or Production DB (`dhbbgfzbyatzvqafnsqp`) writes. Once an approved schema change produces or updates a migration file in `supabase/migrations/`, pushing it to Development (`vlmxciuogczumumrwyot`) proceeds automatically per `AGENTS.md` and `supabase/AGENTS.md`.
- **Verification & Reporting (Phases 6–7)**: Follow `rules/testing/01-test-selection.md`, `.agents/rules/post_change_5_stage_ui_qa.md` (for UI/UX changes), `rules/testing/14-test-reporting.md`, and `AGENTS.md` §18–19 (including persistent memory updates in `AI/STATE.md`, `AI/CURRENT_TASK.md`, and `AI/CHANGELOG_AI.md`).
