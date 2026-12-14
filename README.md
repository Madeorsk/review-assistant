<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: reduce)" srcset="brand/lockup-on-dark.svg">
  <source media="(prefers-reduced-motion: reduce)" srcset="brand/lockup.svg">
  <source media="(prefers-color-scheme: dark)" srcset="brand/lockup-animated-on-dark.svg">
  <img alt="Review Assistant" src="brand/lockup-animated.svg" width="440">
</picture>

<br><br>

**Review AI-written branches in Claude Code, and understand every change.**

Claude wrote the code. Now it walks you through it, point by point,<br>
answers your questions, and fixes what you ask for.

</div>

---

## Why

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/code-eye-white.svg">
  <img align="right" alt="" src="brand/code-eye-black.svg" width="56">
</picture>

Reading a big diff written by an agent is tiring. You approve things you only half understand.

Review Assistant turns the branch into a **guided review**. Claude explains its own work, most important change first, with the code, a diagram or a step-by-step walkthrough. You check each part, ask questions, and send fixes, all without leaving Claude Code.

You end the review knowing the code, not just approving a diff.

## What you get

- **Ranked review points.** Each concern of the branch, most critical first, with a plain-words explanation.
- **Items you check one by one.** Code with its diff, diagrams, images, short texts, and animated walkthroughs that light up the code step by step.
- **Tests, judged.** Every changed test, or existing test covering the change. Mark it OK, or challenge it when it does not really pin the behavior.
- **Comment threads Claude answers.** Ask a question or request a change on any lines. Claude replies in the thread, proposes a fix, and applies it once you validate.
- **Two places to review.** A pane inside Claude Code, driven by the keyboard, and a web view in your browser with the full picture.

## Install

### From a release (recommended)

You need [Claude Code](https://claude.com/claude-code) and Node.js.

```sh
claude plugin marketplace add https://code.zeptotech.net/Madeorsk/review-assistant/releases/download/latest/marketplace.json
claude plugin install review-assistant@review-assistant
```

`latest` follows the newest release. To stay on one version, put its tag instead: `.../releases/download/v0.2.0/marketplace.json`.

To update, refresh the marketplace, then the plugin:

```sh
claude plugin marketplace update review-assistant
claude plugin update review-assistant@review-assistant
```

Then run `/reload-plugins` in a running session, or start a new one.

To install it for every session of a project, devcontainers included, put this in the project's `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "review-assistant": {
      "source": {
        "source": "url",
        "url": "https://code.zeptotech.net/Madeorsk/review-assistant/releases/download/latest/marketplace.json"
      },
      "autoUpdate": true
    }
  },
  "enabledPlugins": { "review-assistant@review-assistant": true }
}
```

### From the sources

You also need pnpm.

```sh
git clone <this repository> review-assistant
cd review-assistant
pnpm install
pnpm build
```

The build puts the whole plugin in `packages/mod/plugin`. Start Claude Code with it:

```sh
claude --plugin-dir /path/to/review-assistant/packages/mod/plugin
```

To load it in every session, set `CLAUDE_CODE_PLUGIN_DIRS` to that same absolute path instead, in your shell or in a devcontainer's `containerEnv`.

## How to use it

### 1. Let Claude write the branch

Work as usual. When the branch is ready for review, stay in the same session: Claude knows why it made each change.

### 2. Start the review

```
/code-review-start
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/loader-scan-blink-white.svg">
  <img align="right" alt="" src="brand/loader-scan-blink-black.svg" width="56">
</picture>

Claude reads the diff against the base branch and builds the review: ranked points, tests, and the files not worth reviewing. Give another base when needed: `/code-review-start origin/develop`.

The review pane opens above the prompt.

Pick up a review later, in any session on the same branch, without rebuilding it:

```
/code-review-open
```

### 3. Review in the pane

Press **ctrl+x tab**, or click the pane, to give it the keyboard. The list is on the left, a preview of the current row on the right.

| Key | Does |
| --- | --- |
| **↑ ↓** | Move through points, items, steps, tests and threads |
| **Enter** | Check the row and jump to the next one left. On a thread, reply |
| **c** | Comment on the item, or challenge the test |
| **v** | Validate Claude's proposed fix |
| **a** | Apply now: let Claude fix without waiting for validation |
| **x** | Resolve the thread |
| **u** | Jump to the first unchecked row |
| **s** | Submit the batch of comments |
| **j k** | Scroll the preview |

Press **Esc** to give the keyboard back to the prompt. The pane shrinks to five lines and stays there.

### 4. Or review in the browser

```
/code-review-web
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/loader-scan-white.svg">
  <img align="right" alt="" src="brand/loader-scan-black.svg" width="56">
</picture>

It starts a small local server and links the review from the pane. The web view shows everything at once: code with its full context, diagrams, walkthroughs you play with **←** and **→**, and go-to-definition in the code when a language server is set up.

| Key | Does |
| --- | --- |
| **j k** or **↑ ↓** | Move through points and items |
| **Enter** or **Space** | Check the focused item, or the whole point |
| **c** | Comment on the focused code |
| **t** | Switch between points and tests |
| **u** | Jump to the first unchecked item, then to the first test left to judge |
| **o** / **h** | Mark a test OK / challenge it |

Select lines in any code view to comment on exactly those lines.

#### Go to definition

Ctrl+click a name, or press **F12**, to jump to its definition. It works when the reviewed repo has a supported language server:

| Language | Language server | Where it is looked for |
| --- | --- | --- |
| TypeScript, JavaScript | TypeScript 7 or later (`tsc --lsp`) | The repo's `node_modules/typescript` |
| PHP | [Intelephense](https://intelephense.com) | The repo's `node_modules/.bin`, then your `PATH` |

Each one starts once the page shows a file of its language. Install the project's dependencies first, like `composer install`, so definitions inside libraries resolve.

### 5. Talk with Claude

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/loader-blink-white.svg">
  <img align="right" alt="" src="brand/loader-blink-black.svg" width="56">
</picture>

Each comment opens a thread. Pick how Claude handles it:

- **Live**: Claude picks it up right away, as soon as it is free. Good for questions and anything blocking.
- **Batched**: kept as a draft until you submit the batch. Good for small remarks you collect while reading.
- **Apply now**: on a live comment, Claude fixes it without waiting for your validation. Good for obvious fixes.

A thread shows when Claude is answering or applying a fix. When Claude proposes a fix, validate it: Claude applies it, commits, and resolves the thread. The review points it touched lose their check, so you look at them again.

## Tips for a good review

- **Go in order.** Points are ranked. The first one is the change that matters most.
- **Check items, not just points.** A point is reviewed once each of its items is.
- **Play the walkthroughs.** They follow one run through the code, step by step: the fastest way to get how the pieces fit.
- **Challenge weak tests.** A test that passes whatever the code does protects nothing. Challenge it and say why.
- **Batch the small stuff.** Keep live comments for what blocks you, batch the rest and submit once.
- **Ask "why".** Claude answers in the thread. If you do not understand a change, the review is not done.
- **Restart after big changes.** Run `/code-review-start` again: the review moves to the new head, keeps your threads, and keeps the checks of what did not change.

## Where things live

The review is a JSON file in your repository, `.claude/code-review/<branch>.json`. Commit it to share a review, or ignore it to keep it local.

Its earlier versions sit beside it, in `<branch>.history`. Claude can bring one back when a change goes wrong.

## Settings

Settings are JSON files. Ask Claude to change them, or edit them yourself:

| File | Applies to |
| --- | --- |
| `.claude/code-review/<branch>.settings` | This review only |
| `.claude/code-review/.settings.json` | Every review of the repo |
| `~/.claude/code-review/settings.json` | Every repo you review |

The first file that sets a value wins.

| Setting | What it does | Default |
| --- | --- | --- |
| `historySize` | How many earlier versions of the review are kept. `0` keeps none. | `10` |

```json
{ "historySize": 15 }
```

## Development

pnpm TypeScript monorepo:

| Package | What it is |
| --- | --- |
| `packages/core` | The review model, the agent tools and prompts |
| `packages/mod` | The Claude Code plugin: pane, commands, agent wake-up |
| `packages/server` | The local web server and its language server relay |
| `packages/web` | The React web view |

```sh
pnpm check                                  # typecheck and tests of core, server, web
pnpm build                                  # server, web and plugin into packages/mod/plugin
pnpm --filter @review-assistant/mod test    # plugin tests, after a build
```

### Releasing

Run the **Release** workflow from the repository's Actions tab, with the new version, like `0.2.0`. It sets the version, tests and builds, commits and tags `v0.2.0` on main, then publishes the Forgejo release with two assets: the plugin zip and its `marketplace.json`.

To build a release by hand, run `scripts/release.sh 0.2.0` on main. The assets land in `dist/release`. Push what it prints, then upload them to a new Forgejo release for the tag.

---

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/code-eye-on-dark.svg">
  <img alt="" src="brand/code-eye.svg" width="40">
</picture>

Made with Claude, reviewed with Claude.

</div>
