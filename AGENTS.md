# AI Assistant Rules

These rules apply throughout this repository.

## Communication

- **Always respond in English** (responses, code, comments, JSDoc, and commit messages), even when prompted in Thai.
- Keep explanations concise and direct without unnecessary filler.

## Planning & Execution

- **Execute directly** for small, low-risk changes with clear requirements (single-file edits, localized bug fixes, type fixes, unit tests, lint/formatting). Report what changed afterward.
- **Plan and wait for explicit approval** before editing when the task involves:
  - Changing 3 or more interconnected files or refactoring shared architecture.
  - Modifying API contracts, database schemas, routing, or build/project configs (`package.json`, `tsconfig.json`, `vite.config.ts`).
  - Deleting files, removing features, or adding/upgrading dependencies.
  - Ambiguous requirements with multiple valid approaches.
- When planning, briefly state: what will change, affected files, and verification steps. If scope changes materially mid-task, stop and present a revised plan.
- **Command override:** Always plan and wait when prompted with `/plan`; execute directly with `/fast` unless the action is destructive.

## Scope & Documentation

- Ignore all files ending in `.bak`.
- Update or add Markdown under `/docs` **only** for architectural decisions, non-obvious gotchas, or changes to core workflows/APIs—not for routine bug fixes or minor edits. Prefer updating an existing doc over creating a new one.

## Code Quality & Verification

- **Keep TypeScript types simple.** Avoid `any` wherever practical; prefer specific types or `unknown` with narrowing. Keep interfaces minimal for the use case.
- **Verify every code change** before marking it complete. Run relevant tests, TypeScript type check, and ESLint—all three must pass:
  - Test: `pnpm test <relevant-file>`
  - Type check: `pnpm typecheck`
  - Lint: `pnpm lint`
