# Revia v0.9.0

## What's new

- **Shared teamspace images.** Paste, drop, or pick an image in the editor. Revia optimizes images on your device and retries pending uploads when you reconnect to the teamspace. Previously viewed images stay available offline. Images also move with local notes when you move them into a teamspace.
- **Teamspace storage.** See image and document usage in Settings → Teamspace. Relay admins can adjust the shared image quota.
- **English and Turkish.** Revia follows a supported system language on first launch. You can switch languages in Settings → Appearance.
- **Customizable sidebar.** Show or hide sidebar items on your device. Right-click an empty area of the sidebar to create a page, board, table, or folder.
- **In-app changelog.** Open Changelog from the sidebar or the About section in Settings.

## Changes

- Accent gradients are softer, and the New button has a clearer hover state.

## Fixes

- Live viewer avatars display correctly on board cards.
- The title bar can be dragged from Home, Meetings, and My Tasks.

## Updating a self-hosted relay

Shared images and storage controls require relay 0.2.0 or later with image storage enabled. Redeploy the existing Cloudflare Worker with the v0.9.0 relay code and its Wrangler v4 migration, then choose **Check again** under Settings → Account and sync. Notes continue to sync on older relays. [Relay code](https://github.com/schyro/revia/tree/v0.9.0/apps/relay)

The relay stores shared image files. GitHub snapshots contain image references only. [Image storage and backups](https://github.com/schyro/revia/blob/v0.9.0/README.md#teamspace-images-and-storage)

# Revia v0.8.1

Download the Windows installer from the release assets. If Revia is already installed, it will offer the update after the release is published.

## What's new

- **Local image uploads.** Add images from your device to pages in your local workspace. Uploaded images are stored on that device.
- **Board card styles.** Choose Compact, Assignment row, or Edge accent in the board's view settings. Your choice is saved on your device.
- **Live board card viewers.** See which teammates are viewing a card from their avatars on the board.

## Changes

- The Revia website and refreshed README walk through installation and team setup, with screenshots of all eight themes. [Revia website](https://schyro.github.io/revia/)

## Fixes

- The teamspace header now shows teammates who are online across the active teamspace, including when they are on another page.
- **Mark all as read** now includes due tasks and meeting reminders, so they no longer leave the Inbox unread count behind.

## Updating a self-hosted relay

Redeploy your existing Cloudflare relay using the v0.8.1 relay code to enable teamspace presence and live board card viewers for teammates on v0.8.1. [Relay code for v0.8.1](https://github.com/schyro/revia/tree/v0.8.1/apps/relay)
