# MD Editor

A fast, **lossless**, cross-platform Markdown desktop editor built with **Tauri v2** (Rust backend), **Vite**, **TypeScript**, and **CodeMirror 6**. Uses your OS's native WebView (**WKWebView** on macOS, **WebView2** on Windows) — no Electron, no bundled Chromium (~3.6 MB macOS `.app` bundle).

![MD Editor Icon](docs/icon.png)

> Live showcase page: **[https://xom669.github.io/md-editor/](https://xom669.github.io/md-editor/)** (auto-deployed from [`docs/index.html`](docs/index.html) via [`.github/workflows/pages.yml`](.github/workflows/pages.yml)).

## Download

- **macOS Direct Download (.dmg):** [MD-Editor-1.0.0-macOS.dmg](https://github.com/xom669/md-editor/releases/download/v1.0.0/MD-Editor-1.0.0-macOS.dmg)
- **Download by Command (macOS Terminal):**
  ```bash
  curl -fL "https://github.com/xom669/md-editor/releases/download/v1.0.0/MD-Editor-1.0.0-macOS.dmg" -o ~/Downloads/MD-Editor.dmg && open ~/Downloads/MD-Editor.dmg
  ```
  > Note (ad-hoc signed): if macOS Gatekeeper blocks the first launch, run `xattr -cr "/Applications/MD Editor.app"` or right-click → **Open**.

## Features

- **100% lossless Markdown I/O**: preserves `LF` / `CRLF` line endings, optional UTF-8 BOM, trailing spaces, blank lines, indentation, and missing trailing newlines byte-for-byte.
- **Atomic saves**: writes to a hidden same-directory temp file, flushes with `sync_all()`, and atomically renames over the target (cleans up on error).
- **Glassware UI & Custom Themes**: frosted translucent panels (`backdrop-filter`) with ambient gradients and 5 themes selectable from the **View** menu:
  - `Light Glass` & `Dark Glass`
  - **No. 02 — Oceanic Depth** (`#0B284B` / `#134078` / `#1E5CA6` / `#2B7AC9` / `#3898EC`)
  - **No. 42 — Neon Glitch** (`#1C2128` / `#9D00FF` / `#255CEB` / `#00E575` / `#5BFF2B`)
  - **No. 45 — Tech-Noir** (`#E5D400` / `#4E545C` / `#1F2229` / `#9E1422` / `#590D18`)
- **In-app header menu bar**: `File` (New, Open, Save, Save As), `Edit` (Undo, Redo, Find, Replace), and `View` (Source / Split / Preview, Soft Wrap, Line Numbers, Recent Sidebar, Themes).
- **Document title bar + Save button**: shows the active filename (or `Untitled`), saved/unsaved status, and a one-click **Save** button.
- **Markdown formatting & sizing toolbar**: heading dropdown (`Normal`, `Heading 1–6`), bold, italic, strikethrough, inline code, blockquote, bullet/numbered lists, link, horizontal rule, and `A−` / `A+` font-size controls (persisted in `localStorage`).
- **Live Split & Preview modes**: powered by `markdown-it` + `DOMPurify` (HTML sanitized, `html: false`).
- **Find & Replace**: wired directly to `@codemirror/search` with live match counts.
- **External file watching**: detects on-disk edits via `notify` (filters to the exact canonicalized file and suppresses self-save alerts).
- **Native file dialogs**: AppKit (`NSOpenPanel` / `NSSavePanel`) via `objc` on macOS, PowerShell `System.Windows.Forms` dialogs on Windows.
- **Footer stats**: `Ln/Col` (1-indexed), word count, character count, byte size, encoding, EOL (`LF`/`CRLF`), and active mode.

## How It Is Made

| Layer | Technology | Role |
|-------|------------|------|
| Desktop Shell & IPC | **Tauri v2** (Rust) | Native window, menus, capabilities (`core:default`), event bridge, ~3.6 MB bundle |
| File Engine | **Rust** (`std::fs`, `serde`) | Strict UTF-8 decoding, EOL/BOM metadata tracking, atomic temp+fsync+rename saves |
| Native Dialogs | **AppKit (`objc`)** / **PowerShell** | Zero extra Rust dialog crates; uses null-terminated `CString` on macOS and escaped PowerShell literals on Windows |
| File Watcher | **`notify` v5** | Non-recursive parent-dir watcher (survives atomic renames) filtered to the exact file |
| Editor Core | **CodeMirror 6** (`minimalSetup` + `@codemirror/lang-markdown`) | Compartmented Soft Wrap & Line Numbers (no duplicate gutters), search, history, programmatic-change annotations |
| Preview Engine | **`markdown-it` + `DOMPurify`** | Safe, live-rendered Markdown in Split and Preview modes |
| UI & Styling | **TypeScript (strict) + Vite + CSS** | Frosted glassware UI with CSS custom-property theme switching |
| Testing & CI | **Vitest** + **`cargo test`** + **GitHub Actions** | Unit tests for store & lossless file round-trips; macOS + Windows build matrix + Pages deploy |

## Keyboard Shortcuts

| Action | macOS | Windows / Linux |
|--------|-------|-----------------|
| New File | `⌘N` | `Ctrl+N` |
| Open File | `⌘O` | `Ctrl+O` |
| Save | `⌘S` | `Ctrl+S` |
| Save As | `⇧⌘S` | `Ctrl+Shift+S` |
| Find | `⌘F` | `Ctrl+F` |
| Replace | `⇧⌘F` | `Ctrl+Shift+F` |
| Toggle Source / Split | `⌘E` | `Ctrl+E` |
| Toggle Line Numbers | `⌘,` | `Ctrl+,` |

## Project Structure

```text
MD Editor/
├── docs/                   # GitHub Pages showcase site (index.html, icon.png)
├── src/
│   ├── main.ts             # Header menus, toolbar, IPC wiring, shortcuts, preview sync
│   ├── store.ts            # Observable state store + theme persistence
│   ├── store.test.ts       # Vitest unit tests (11 tests)
│   ├── editor/editor.ts    # CodeMirror 6 wrapper, search helpers, formatting commands
│   └── styles/glass.css    # Glassware UI + 5 themes (incl. Oceanic Depth, Neon Glitch, Tech-Noir)
├── src-tauri/
│   ├── src/
│   │   ├── main.rs         # Tauri builder, native menu bar events, app state init
│   │   ├── commands.rs     # IPC command handlers
│   │   ├── dialog.rs       # macOS AppKit / Windows PowerShell file dialogs
│   │   ├── file.rs         # Lossless read/serialize/atomic save + 9 Rust unit tests
│   │   ├── state.rs        # AppState, recent files, active watchers
│   │   ├── watcher.rs      # External file-change watcher
│   │   └── error.rs        # Structured IPC error types
│   ├── capabilities/       # Tauri v2 capability grants
│   ├── icons/              # .icns, .ico, .png app icons
│   └── tauri.conf.json     # Tauri v2 configuration & CSP
├── .github/workflows/
│   ├── build.yml           # macOS + Windows build matrix
│   └── pages.yml           # GitHub Pages deployment
├── LICENSE                 # MIT License
└── README.md
```

## Build & Run

### Prerequisites
- **Node.js 18+** and **npm**
- **Rust toolchain** (stable; `1.82+`)
- **macOS**: Xcode Command Line Tools (macOS 13+)
- **Windows**: Visual Studio 2022 C++ Build Tools + WebView2 Runtime

### Development & Testing

```bash
npm install
npm run typecheck
npm run test          # Vitest store tests (11/11)
cd src-tauri && cargo test   # Rust lossless I/O round-trip tests (9/9)
```

### Production Build

```bash
npm run build            # Typecheck + Vite production build
npm run package:mac      # macOS .app bundle (~3.6 MB)
npm run package:dmg      # macOS .dmg installer (~1.9 MB)
npm run package:win-msi  # Windows .msi installer (run on Windows / CI)
```

## Credits & Socials

Built by **Dipanjan Baidya** (`xom669`) — Kolkata, India

- Portfolio: [xom669.in](https://xom669.in)
- GitHub: [github.com/xom669](https://github.com/xom669)
- LinkedIn: [linkedin.com/in/dipanjanbaidya](https://www.linkedin.com/in/dipanjanbaidya)
- Instagram: [@xom669](https://instagram.com/xom669)
- X: [@xom669](https://x.com/xom669)
- Email: [dipanjan@xom669.in](mailto:dipanjan@xom669.in)

## License

Released under the [MIT License](LICENSE) © 2026 Dipanjan Baidya.
