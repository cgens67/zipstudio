# ZipStudio

**ZipStudio** is a browser-based IDE and GitHub workflow studio styled with **Material Design 3 Expressive** web adaptations. Import `.zip` archives or local files in the browser, edit syntax-highlighted code with a live preview, review inline or side-by-side diffs, run terminal and Git commands, collaborate over WebSockets, and manage repositories, commits, issues, branches, and pull requests on GitHub.

---

## Features

### Workspace and File Explorer
- **In-browser ZIP import and export.** Extract `.zip` archives into browser memory with determinate progress overlays, or download your workspace as a `.zip` file.
- **Extract or keep archive prompt.** When importing a `.zip` via *Import Files*, ZipStudio asks whether to unpack its contents into your target folder or add the `.zip` file as a binary archive.
- **File and code search.** Filter nested files across every folder level in Explorer, plus workspace-wide search and replace with case, whole-word, and regex filters.
- **Drag and drop and binary viewers.** Drop files, folders, or archives onto the window, with dedicated viewers for fonts, audio and video, and binary archives.

### Code Editor and Diff Viewer
- **Chunked syntax highlighting.** Prism highlighting stays aligned across multi-thousand-line files.
- **Inline and side-by-side diff viewer.** Open modified files from Source Control to inspect line-by-line additions and deletions, switch layouts, or revert changes.
- **Plain English explanations.** Trilingual (English, Simplified Chinese, Malay) plain-language breakdowns for common source and config files.

### Terminal and GitHub Integration
- **Workspace shell commands.** Includes `ls`, `cd`, `cp`, `mv`, `rm`, `mkdir`, `cat`, `head`, `tail`, `find`, `grep -rn`, `diff -u`, `sed -i`, `xargs`, `jq`, `zip`, `unzip`, `base64`, pipes (`|`), `&&` and `||` chaining, Tab autocomplete, and `↑`/`↓` command history.
- **Git commands and `git grep`.** Supports `git status`, `git diff <file>`, `git branch`, `git checkout -b`, `git switch`, `git stash push/list/pop`, `git grep -n -i -E`, and `git grep -l ... | xargs sed -i ...`.
- **GitHub sync, commit descriptions, issues, and repository visibility.** Sign in with GitHub OAuth or a Personal Access Token, click the active repository name in the top bar to open it on GitHub, toggle repository visibility between public and private, switch branches, browse Issues and PR or commit comments, set commit names with optional extended descriptions, and apply conventional commit templates.

### Live Collaboration and Responsive Layouts
- **WebSocket collaboration.** Room-based collaborative editing with cursor presence, color badges, and line-level conflict reconciliation.
- **Desktop and mobile layouts.** Uses a Navigation Rail with split Code/Preview panes and a resizable terminal on desktop, and a top bar with bottom navigation on mobile.

---

## Material Design 3 Expressive Web Components

ZipStudio implements M3 Expressive components using CSS custom properties, `@material/web` switches, and custom React, SVG, and `requestAnimationFrame` animations:

> *Note: There is no native Jetpack Compose M3 Expressive API on the web. The morphing indicators, wavy progress bars, and spring button morphs are custom web implementations that follow M3 Expressive geometry, motion, and accessibility guidelines.*

- **Button shape morphing (`src/index.css`, `src/components/M3Components.tsx`).** `M3Button` (`.m3-morph-btn`) starts as a pill (`9999px`) and morphs to a squircle (`8px` to `12px`) with underdamped spring easing on press and while loading (`aria-busy="true"`). `M3IconButton` (`.m3-icon-morph-btn`) starts circular and morphs to a rounded square on press or when toggled active (`aria-pressed="true"`). Color swatches, avatars, and status dots opt out with `.no-morph`.
- **Morphing shape loading indicator (`M3MorphLoader`).** Interpolates 96 polar samples across 7 shapes (*Soft Burst, Cookie 9-Sided, Pentagon, Pill, Sunny, Cookie 4-Sided, Oval*) with Catmull-Rom Bezier curves, damped spring easing, and 90-degree rotational steps via `requestAnimationFrame`.
- **Wavy progress indicators (`M3WavyLinearProgress`, `M3WavyCircularProgress`).** Uses `ResizeObserver` sizing for uniform stroke width, rounded caps, visible track gaps, determinate stop dots, amplitude flattening at `0%` and `100%`, and dual-segment indeterminate sweeps.
- **Accessibility and reduced motion.** Supports Light and Dark WCAG contrast tokens, `:focus-visible` outlines, `role="progressbar"` and `role="status"` semantics, and `prefers-reduced-motion: reduce`.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, `@material/web` (`<md-switch>`), PrismJS, JSZip, Lucide / Material Symbols Rounded (FILL 1)
- **Backend / Collab:** Express 4, WebSocket (`ws`), `tsx`
- **Package Manager:** Bun (`bun.lock`)

---

## Getting Started

### Install dependencies
```bash
bun install
```

### Run locally (dev server with Vite middleware + WebSocket collab)
```bash
bun run dev
```

The app runs on `http://localhost:3000`.

### Environment variables
Copy `.env.example` to `.env` if you want to configure optional GitHub OAuth credentials:
```bash
GITHUB_CLIENT_ID=your_client_id
GITHUB_CLIENT_SECRET=your_client_secret
APP_URL=http://localhost:3000
```
If OAuth is not configured, you can still sign in using a GitHub Personal Access Token (PAT) directly inside ZipStudio.

---

## Scripts

| Command | Description |
| --- | --- |
| `bun run dev` | Start the full-stack Express + Vite + WebSocket dev server on port 3000 |
| `bun run build` | Build the production SPA bundle into `dist/` |
| `bun run start` | Run the server entry point (`server.ts`) |
| `bun run lint` | Type-check the codebase with `tsc --noEmit` |
| `npx tsx --test src/utils/*.test.ts` | Run the unit test suite (40 tests) |

---

## Deploying to Vercel

ZipStudio ships with a clean `bun.lock` using only npm registry packages (no unpinned GitHub tarball dependencies).

- **Install Command:** `bun install` (auto-detected via `bun.lock`)
- **Build Command:** `bun run build`
- **Output Directory:** `dist`

*(Note: Real-time WebSocket collaboration requires a persistent Node/Bun server such as `server.ts`; static hosting on Vercel serves the full client-side IDE, ZIP workflows, virtual terminal, and GitHub PAT sync.)*

---

## License

SPDX-License-Identifier: Apache-2.0
