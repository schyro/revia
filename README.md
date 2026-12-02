<div align="center">

# Revia

**Notes and boards for a small team. Works offline, syncs live, costs nothing to run.**

A Notion-like desktop app: nested pages, a block editor, kanban boards and tables. Every edit is saved on your machine first and merged in real time when you are online.

![Tauri 2](https://img.shields.io/badge/Tauri-2-24c8db?logo=tauri)
![React 19](https://img.shields.io/badge/React-19-149eca?logo=react)
![Yjs](https://img.shields.io/badge/sync-Yjs%20CRDT-f59e0b)
![Cloudflare Workers](https://img.shields.io/badge/relay-Cloudflare%20Workers-f38020?logo=cloudflare)
![Windows](https://img.shields.io/badge/platform-Windows-0078d4)
![License MIT](https://img.shields.io/badge/license-MIT-4c9a2a)

[Features](#-features) · [Screenshots](#-screenshots) · [Quick start](#-quick-start) · [Self-hosting](#-self-hosting) · [Releasing](#-releasing)

</div>

---

![The Revia board view: a sprint with To do, In progress and Done columns, cards with priority and tag chips and due dates.](.github/assets/board.png)

## ✨ Features

- **Pages and a block editor.** Nested pages with headings, lists, checklists, tables and code blocks (BlockNote).
- **Boards and tables.** Databases with typed properties (status, select, tags, dates, people, numbers, links), shown as kanban boards or tables.
- **Filters, sorts and saved views.** Each view keeps its own filters and sort order, shared with the team.
- **Search everything.** `Ctrl+K` opens a quick switcher that searches page titles and page content.
- **Templates.** Reusable page templates, and row templates for each board.
- **Mentions and reminders.** `@` mentions people and pages. An inbox lists mentions of you and the rows due for you, with desktop notifications.
- **Offline first.** All data lives in [Yjs](https://yjs.dev) documents on your machine. Edits merge without conflicts when you reconnect.
- **Teamspaces backed by GitHub.** Sign in with GitHub. A teamspace is a private repository; whoever can access the repository can access the teamspace.
- **Hourly backups.** The relay commits binary snapshots of every changed document to the teamspace's repository. You can restore from the app.
- **Free to run.** The sync relay fits in Cloudflare's free plan.

## 🖼️ Screenshots

| | |
| --- | --- |
| ![A page with headings, a bullet list, a table and a checklist.](.github/assets/page.png) | ![The quick switcher searching for "launch".](.github/assets/switcher.png) |
| **Pages** with a block editor | **Quick switcher** over titles and content |
| ![A table view with a Priority filter open.](.github/assets/filter.png) | ![The table view in the light theme.](.github/assets/table-light.png) |
| **Filters and sorts** per view | **Light and dark** themes |

## 🧭 How it works

```
Desktop app (Tauri + React)  ──WebSocket──▶  Relay (Cloudflare Worker + Durable Objects)
  Yjs docs, saved in SQLite                     one room per document, merges updates
                                                        │ hourly
                                                        ▼
                                          private GitHub repository (backup)
```

- Each page, each database and each teamspace is one Yjs document.
- The app keeps every document in a local SQLite database, with a full-text index next to it for search.
- The relay keeps the merged copy of each document. Rooms hibernate when idle, so a small team stays within the free plan.
- GitHub is only a backup. Nothing reads from it during normal use.

## 🚀 Quick start

**Prerequisites (Windows):** Node.js 24, Rust (`winget install --id Rustlang.Rustup`), Visual Studio Build Tools with *Desktop development with C++*, and WebView2 (preinstalled on Windows 11). For other platforms see the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```sh
corepack pnpm install
corepack pnpm --filter @revia/desktop tauri dev   # desktop app
corepack pnpm --filter @revia/desktop dev         # UI only, in a browser
corepack pnpm --filter @revia/relay dev           # relay on localhost:8787
corepack pnpm -r typecheck
corepack pnpm -r test
```

Without a teamspace, notes stay on your machine and nothing else is needed. To sign in and sync, set up a GitHub App and a relay (next section) and copy `apps/desktop/.env.example` to `apps/desktop/.env.local`.

## 🏠 Self-hosting

Each team runs its own GitHub App, relay and data repositories.

**1. Create a GitHub App.** In GitHub, open your profile settings, then **Developer settings → GitHub Apps → New GitHub App**:

- Leave **Callback URL** empty and select **Enable Device Flow**.
- Keep **Expire user authorization tokens** selected.
- Turn the webhook off.
- Under **Repository permissions**, set **Contents** to *Read & write* and leave everything else at *No access*.

Note the **Client ID**. Generate a **private key** for the relay's backups. You don't need a client secret.

**2. Deploy the relay** (`apps/relay`) to Cloudflare:

```sh
corepack pnpm --filter @revia/relay exec wrangler login
corepack pnpm --filter @revia/relay run deploy
corepack pnpm --filter @revia/relay exec wrangler secret put TICKET_SECRET          # any long random string
corepack pnpm --filter @revia/relay exec wrangler secret put GITHUB_APP_CLIENT_ID
corepack pnpm --filter @revia/relay exec wrangler secret put GITHUB_APP_PRIVATE_KEY
```

**3. Point the app at it.** In `apps/desktop/.env.local`, set `REVIA_GITHUB_CLIENT_ID`. In `apps/desktop/.env.production.local`, set `VITE_RELAY_URL` to the relay's URL (see `apps/desktop/.env.example`).

**4. Create a teamspace.** Create a private repository with a README, install your GitHub App on it (**Only select repositories**), and add your teammates as collaborators. In Revia, sign in with GitHub and pick the repository.

## 📦 Releasing

Releases are built by GitHub Actions (`.github/workflows/release.yml`) when a `v<version>` tag is pushed. The workflow attaches the Windows installer and the updater files to a draft release. Installed apps update themselves once you publish it.

One-time setup:

1. Generate the updater key: `corepack pnpm --filter @revia/desktop tauri signer generate -w <path outside the repo>`. Keep the key and its password safe. Without them, installed apps can't be updated.
2. In **Settings → Secrets and variables → Actions**, add these:
   - Variables: `REVIA_RELAY_URL`, `REVIA_GITHUB_CLIENT_ID` and `UPDATER_PUBKEY` (the `.pub` file's contents).
   - Secrets: `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

For each release, bump the version in `apps/desktop/src-tauri/tauri.conf.json`, `apps/desktop/src-tauri/Cargo.toml` and `apps/desktop/package.json`. Push a matching tag (`v0.2.0`), then publish the draft release.

## 🗂️ Repository layout

```
apps/desktop    Tauri 2 + React app (Rust side in src-tauri)
apps/relay      Cloudflare Worker: Yjs sync relay and hourly GitHub backup
packages/core   shared types, zod schemas, ordering and query helpers
```

## 📄 License

[MIT](LICENSE)
