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

[Features](#-features) · [Screenshots](#-screenshots) · [Install](#-install) · [Sync with a team](#-sync-with-a-team) · [Development](#-development)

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
- **Offline first.** Documents live in [Yjs](https://yjs.dev) on your machine. Edits merge when you reconnect. Previously viewed team images are cached on the device.
- **Teamspaces backed by GitHub.** Sign in with GitHub. A teamspace is a private repository; whoever can access the repository can access the teamspace.
- **Shared images.** Paste, drop or choose an image in a teamspace. Revia optimizes it on your device, caches it locally and retries pending uploads when you reconnect.
- **Hourly backups.** The relay commits binary snapshots of every changed document to the teamspace's repository. You can restore from the app.
- **AI agents (MCP).** An optional local MCP server lets any MCP client read, write and organize pages, databases and tasks.
- **Free to run.** The sync relay fits in Cloudflare's free plan.

## 🖼️ Screenshots

| | |
| --- | --- |
| ![A page with headings, a bullet list, a table and a checklist.](.github/assets/page.png) | ![The quick switcher searching for "launch" and finding the Product launch page.](.github/assets/switcher.png) |
| **Pages** with a block editor | **Quick switcher** over titles and content |
| ![A table view with a Priority filter set to High and Medium.](.github/assets/filter.png) | ![The table view split into diagonal strips, one for each of the eight themes.](.github/assets/themes.png) |
| **Filters and sorts** per view | **Eight themes**, light and dark |

## 🧭 How it works

```
Desktop app (Tauri + React)  ──WebSocket──▶  Relay (Cloudflare Worker + Durable Objects)
  Yjs docs, saved in SQLite                     one room per document, merges updates
                                                        │ hourly
                                                        ▼
                                          private GitHub repository (backup)
```

- Each page, each database and each teamspace is one Yjs document. Image blocks store references to files in the relay's private SQLite-backed AssetStore.
- The app keeps every document in a local SQLite database, with a full-text index next to it for search.
- The relay keeps the merged copy of each document. Rooms hibernate when idle, so a small team stays within the free plan.
- GitHub is only a backup. Nothing reads from it during normal use.

## ⬇️ Install

Download the Windows installer (`.exe`) from the [latest release](https://github.com/schyro/revia/releases/latest) and run it. Nothing else is needed: without a teamspace, your notes stay on your machine.

Revia updates itself: installed apps check for new releases and offer a restart. If Windows SmartScreen warns about an unrecognized app on first install, choose **More info → Run anyway**.

## 👥 Sync with a team

To share pages with others, one person sets up a relay once. Everyone else only installs Revia, chooses **Sign in with GitHub** and enters the relay's address.

**1. Deploy the relay.** Click the button and follow Cloudflare's steps. It copies `apps/relay` into a new repository in your account and deploys it as a Worker on the free plan. It asks for one secret, `SETUP_PASSWORD`: choose a long random string.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/schyro/revia/tree/main/apps/relay)

**2. Create the relay's GitHub App.** Open `https://<your relay>/setup`, enter the setup password, and choose your account or an organization. GitHub creates the app and hands its credentials to the relay. Then follow the steps the page shows:

- In the app's settings on GitHub, select **Enable Device Flow** and keep **Expire user authorization tokens** selected.
- Create a private repository for each teamspace and install the app on it (**Only select repositories**). Add your teammates as collaborators.

**3. Sign in.** In Revia, choose **Sign in with GitHub**, enter the relay's address, then add a teamspace and pick its repository. Share the relay's address with your teammates.

<details>
<summary>Deploy with Wrangler instead, or replace the app</summary>

The relay is self-contained, so a clone of `apps/relay` is enough:

```sh
cd apps/relay
npm install
npx wrangler login
npx wrangler deploy
npx wrangler secret put SETUP_PASSWORD
```

Secrets set with `wrangler secret put` (`GITHUB_APP_CLIENT_ID`, `GITHUB_APP_PRIVATE_KEY`, `TICKET_SECRET`) override what the setup page stored. That is also the way to replace the app later.

</details>

## 🤖 AI agents (MCP)

Revia can run a local [MCP](https://modelcontextprotocol.io) server, so AI agents such as Claude, Codex or Cursor can work with the open teamspace. It is off by default. Turn it on under **Settings → AI agents**, then copy one of the two client configs shown there:

- **HTTP** (`http://127.0.0.1:41730/mcp` with a bearer token) for clients that take a URL.
- **Command** (`<path to Revia> --mcp`) for clients that launch a process. This bridge reads the token itself, keeps the connection while Revia is closed or restarting, and starts Revia in the tray when an agent calls a tool.

What agents can do:

- **Read** (always): list, search and read pages as Markdown, describe databases, and query rows by property, date range or saved view, sorted and in pages. They can also switch the app to another teamspace.
- **Allow changes** (on by default): create pages, folders, databases, properties and views; add, find and replace text, rewrite or move blocks, or make many edits of a page in one step; create and update up to 100 rows at once; check and edit checklist items; move and reorder pages and rows; add images from this computer. New tags are created as needed.
- **Allow archiving and Trash** (off by default): archive, move to the Trash, restore, and delete blocks inside a page. Pages are never deleted permanently.

Batches are checked before anything is written, and an edit can be refused if the page changed since the agent read it. Changes are recorded as yours. A page an agent edited shows a notice with an undo button, and agents can undo their own edits too; what you changed in the meantime stays. This works for the pages edited last, until Revia closes. The server only listens on this computer and refuses requests from web pages.

## Teamspace images and storage

Existing installations need the updated relay (Wrangler migration `v4`) and desktop client. Deploy the relay first. The new Durable Object uses the same Cloudflare account and GitHub access checks. No separate bucket or service account is needed.

Revia checks the saved relay on startup, on reconnect and when settings open. **Settings → Account and sync** shows its version and an upgrade guide for older installations. Shared uploads and storage controls require relay 0.2.0 or later with `features.imageStorage` enabled. Older relays continue to sync notes. Images on whiteboards in a teamspace require relay 0.4.0 or later. After upgrading the existing Worker, select **Check again** to enable images without signing in again.

**Settings → Teamspace** shows the synced sizes of images, page content, databases and workspace metadata. Older documents are counted when they next sync. These are payload sizes, excluding SQLite overhead and other projects on your Cloudflare account.

The shared image budget defaults to **3,000 MB across all repositories on one relay**. The GitHub App's personal owner can edit it from 0 to 4,500 MB. For an organization-owned app, set the optional Worker variable `STORAGE_ADMIN_ID` to a trusted member's numeric GitHub user ID. This overrides the default owner check. Zero pauses new uploads. Reducing the budget preserves existing images. Leave room for documents and other uses of the account's [Durable Objects quota](https://developers.cloudflare.com/durable-objects/platform/limits/).

The client accepts up to 50 MB per source image and stores up to 2 MB per shared file. Large still images may be resized and converted to WebP. Keep the originals if needed. Images are deduplicated within a repository and downloaded when a page is opened. To finish pending uploads, open the same teamspace on the originating device while connected.

**Backup scope.** GitHub snapshots contain image references only. The relay holds the shared files. Exports include uploaded images that can be read at export time, so export important pages before replacing a relay. Images that no page or whiteboard uses become eligible for cleanup after the period chosen under **Settings → Teamspace**: 1, 7 or 30 days (30 by default, and always 30 on relays before 0.3.0). A page in Trash retains its references until it is permanently deleted.

## 🛠️ Development

Only needed to work on Revia itself.

**Prerequisites (Windows):** Node.js 24, Rust (`winget install --id Rustlang.Rustup`), Visual Studio Build Tools with *Desktop development with C++*, and WebView2 (preinstalled on Windows 11). For other platforms see the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```sh
corepack pnpm install
corepack pnpm --filter @revia/desktop tauri dev   # desktop app
corepack pnpm --filter @revia/desktop dev         # UI only, in a browser
corepack pnpm --filter @revia/relay dev           # relay on localhost:8787
corepack pnpm -r typecheck
corepack pnpm -r test
```

Dev builds suggest the local relay (`http://localhost:8787`) at sign-in.

<details>
<summary>Test shared images locally without a GitHub sign-in</summary>

Run these PowerShell commands in separate terminals from the project root. Use only test data. The local relay bypasses authentication and uses a separate storage directory. Never enable this bypass on a deployed relay.

```powershell
corepack pnpm --filter @revia/relay exec wrangler dev --local --ip 127.0.0.1 --port 18787 --env-file .dev.vars.example --var DEV_AUTH_BYPASS:true --persist-to .wrangler/image-demo
```

```powershell
$env:VITE_DEV_TEAMSPACE = "7391"
$env:VITE_RELAY_URL = "http://127.0.0.1:18787"
corepack pnpm --filter @revia/desktop exec vite --host 127.0.0.1 --port 15420
```

Open `http://127.0.0.1:15420` in two browser profiles. Select **dev/revia-data** in both, create a page and paste an image. Check the other profile and **Settings → Teamspace**. Browser mode skips the desktop SQLite store. Stop both servers with Ctrl+C.

</details>

## 🗂️ Repository layout

```
apps/desktop    Tauri 2 + React app (Rust side in src-tauri)
apps/relay      Cloudflare Worker: Yjs sync relay and hourly GitHub backup
packages/core   shared types, zod schemas, ordering and query helpers
```

## 📄 License

[MIT](LICENSE)
