# ZipStudio

**ZipStudio** is a browser-based IDE and GitHub workflow studio styled with **Material Design 3 Expressive** web adaptations. Import `.zip` archives or local files directly in the browser, edit syntax-highlighted code with a live preview, review inline or side-by-side diffs, run virtual terminal & Git commands, collaborate in real time, and sync branches and pull requests with GitHub.

---

## Features

### Workspace & File Explorer
- **In-Browser ZIP Import & Export:** Extract `.zip` archives directly in memory with live determinate progress overlays, or package and download your workspace as a `.zip` file.
- **Extract vs. Keep Archive Prompt:** When importing a `.zip` via *Import Files*, ZipStudio asks whether to unpack its contents into your destination directory or add the `.zip` file itself as a binary archive.
- **Full File & Folder Search:** Filter deeply nested files across every folder level in the Explorer tree, plus workspace-wide **Search & Replace** (`Aa`, `\b`, regex) with progress indicators and skeleton loading states.
- **Drag & Drop + Binary Viewers:** Drag files, folders, or archives onto the window, with dedicated previews for fonts, audio/video (with a shape-morphing play/pause button), and archive/binary assets.

### Code Editor & Diff Viewer
- **Chunked Syntax Highlighting:** Full Prism-based highlighting that remains aligned and accurate even across large multi-thousand-line files.
- **Inline & Side-by-Side Diff Viewer:** Open modified files straight from Source Control to inspect line-by-line additions/deletions, toggle Inline or Side-by-Side layouts, or revert changes.
- **Plain English Explanations:** Trilingual (English, Simplified Chinese, Malay) plain-language breakdowns for common code and config files.

### Virtual Terminal & Git Integration
- **Workspace Shell Commands:** Built-in support for `ls`, `cd`, `cp`, `mv`, `rm`, `mkdir`, `cat`, `head`, `tail`, `find`, `grep -rn`, `diff -u`, `sed -i` (Linux & macOS syntax), `xargs`, `jq`, `zip`, `unzip`, `base64`, pipes (`|`), `&&`/`||` chaining, Tab autocomplete, and persistent `↑`/`↓` command history.
- **Git Workflows & `git grep`:** `git status`, `git diff <file>`, `git branch`, `git checkout -b`, `git switch`, `git stash push/list/pop`, `git grep -n -i -E`, and `git grep -l ... | xargs sed -i ...`.
- **GitHub Sync & Commit Templates:** Connect via GitHub OAuth or a Personal Access Token (PAT), cancel an in-flight repo asset load cleanly when switching repos, switch branches, inspect PRs, and pick conventional commit templates (e.g., `fix(scope): ...`, `refactor(scope): ...`).

### Live Collaboration & Responsive UI
- **Real-Time Collaboration:** Room-based collaborative editing powered by WebSockets with presence colors, live cursors, and automatic conflict reconciliation.
- **Adaptive Layouts:** Dedicated desktop (Navigation Rail + split Code/Preview + resizable Terminal) and mobile (Top App Bar + bottom Navigation Bar) layouts with Light, Dark, and System themes.

---

## Material Design 3 Expressive (Web Adaptations)

ZipStudio implements M3 Expressive principles using semantic CSS custom properties, `@material/web` switches, and custom React + SVG + `requestAnimationFrame` components:

> *Note: There is no native Jetpack Compose M3 Expressive API on the web. The morphing indicators, wavy progress bars, and spring button morphs below are custom web implementations that follow M3 Expressive geometry, motion, and accessibility guidelines.*

- **Button Shape Morphing (`src/index.css`, `src/components/M3Components.tsx`):**
  - `M3Button` (`.m3-morph-btn`): pill (`9999px`) at rest, softened on hover, morphing to a squircle (`8px`–`12px`) with underdamped spring easing on press and while loading (`aria-busy="true"`).
  - `M3IconButton` (`.m3-icon-morph-btn`): circle at rest, morphing to a rounded square on press or when toggled active (`aria-pressed="true"`).
  - Circular non-morphing elements (color swatches, avatars, status dots) opt out via `.no-morph`.
- **Morphing Shape Loading Indicator (`M3MorphLoader`):**
  - Polar-matched 96-sample smooth Catmull-Rom cubic Bezier morphing across 7 expressive shapes (*Soft Burst, Cookie 9-Sided, Pentagon, Pill, Sunny, Cookie 4-Sided, Oval*) driven by damped spring easing and 90° rotational kicks via `requestAnimationFrame`.
- **Wavy Progress Indicators (`M3WavyLinearProgress`, `M3WavyCircularProgress`):**
  - Pixel-exact `ResizeObserver` sizing (zero SVG stretch distortion) with uniform stroke width, crisp circular endcaps, true gaps between the active wavy segment and flat track, a determinate stop indicator dot, smooth amplitude flattening at `0%`/`100%`, and rhythmic dual-segment indeterminate sweeps.
  - Polar sinusoidal wavy circular progress with real angular gaps in both determinate and indeterminate modes.
- **Contextual Loading States:** Startup reveal, ZIP import/export progress overlays, repository asset sync bar, Explorer tree & Search skeletons, Preview reload indicator, Terminal command wave, Git commit/reset spinners, binary archive inspection bar, and Live Collab connecting status.
- **Accessibility & Reduced Motion:** WCAG-aware semantic Light/Dark tokens, visible `:focus-visible` outlines, `role="progressbar"` / `role="status"` ARIA attributes, and full `prefers-reduced-motion: reduce` support (disabling morphing/wavy/spring motion while preserving static state and readable progress).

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
