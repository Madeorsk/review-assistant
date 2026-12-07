# Review assistant

## Goal

The next-generation AI-assisted code review: the reviewer ends up understanding everything about the code the agent produced, not just approving a diff.

- Every review point teaches. It holds whatever helps understand the change, each item checked on its own: code, a diagram, an image, an animated walkthrough, a short text.
- Text is extremely simple: plain words, short sentences, never a wall of text. People get lost otherwise.
- Graphic, very user friendly, comprehension driven. Judge every feature by how much it helps someone understand the change.
- The reviewer stays in control: comments and test challenges reach the agent from the app directly, no copy-paste.

## Layout

pnpm TypeScript monorepo: `packages/core` (model, tools, prompts), `packages/mod` (Claude Code mod), `packages/server` (local HTTP server, language server relay), `packages/web` (React web UI). Plan: `.claude/plans/review-assistant.md`, never committed.

## Checks

- `pnpm check`: typecheck and core, server, web tests.
- `pnpm --filter @review-assistant/mod test`: mod tests, after a build.
- `pnpm build`: server, web UI and mod into `packages/mod/plugin`.
