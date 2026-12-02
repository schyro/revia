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

Without a teamspace, notes stay on your machine and nothing else is needed. To sign in and sync, the app asks for a relay address when you choose **Sign in with GitHub**. Dev builds suggest the local relay (`http://localhost:8787`).

## 🏠 Self-hosting

Each team runs its own relay, GitHub App and data repositories. Everyone else only installs Revia and enters the relay's address.

**1. Deploy the relay.** Click the button and follow Cloudflare's steps. It copies `apps/relay` into a new repository in your account and deploys it as a Worker. It asks for one secret, `SETUP_PASSWORD`: choose a long random string.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/schyro/revia/tree/main/apps/relay)

<details>
<summary>Or deploy from a clone with Wrangler</summary>

```sh
corepack pnpm install
corepack pnpm --filter @revia/relay exec wrangler login
corepack pnpm --filter @revia/relay run deploy
corepack pnpm --filter @revia/relay exec wrangler secret put SETUP_PASSWORD
```

</details>

**2. Create the relay's GitHub App.** Open `https://<your relay>/setup`, enter the setup password, and choose your account or an organization. GitHub creates the app (Contents read & write, no webhook) and hands its credentials back to the relay. Then follow the steps the page shows:

- In the app's settings on GitHub, select **Enable Device Flow** and keep **Expire user authorization tokens** selected.
- Create a private repository for each teamspace and install the app on it (**Only select repositories**). Add your teammates as collaborators.

**3. Sign in.** Download Revia from the [Releases page](https://github.com/schyro/revia/releases), choose **Sign in with GitHub**, and enter the relay's address. Then add a teamspace and pick the repository.

Secrets set with `wrangler secret put` (`GITHUB_APP_CLIENT_ID`, `GITHUB_APP_PRIVATE_KEY`, `TICKET_SECRET`) override what the setup page stored, which is also the way to replace the app later.

## 📦 Releasing

Releases are built by GitHub Actions (`.github/workflows/release.yml`) when a `v<version>` tag is pushed. The workflow attaches the Windows installer and the updater files to a draft release. Installed apps update themselves once you publish it. Installers carry no deployment values: every user enters their team's relay.

One-time setup:

1. Generate the updater key: `corepack pnpm --filter @revia/desktop tauri signer generate -w <path outside the repo>`. Keep the key and its password safe. Without them, installed apps can't be updated.
2. In **Settings → Secrets and variables → Actions**, add these:
   - Variable: `UPDATER_PUBKEY` (the `.pub` file's contents).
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
