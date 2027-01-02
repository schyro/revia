# Revia v0.16.0

## Changes

- Ctrl+Z now covers boards and tables as a whole: property values, properties, options, views, filters and sorts. It also works while their menus are open.
- Deleting a property, a view or an option shows a notice with an undo button.
- Menus work with the keyboard: arrow keys, Home and End move through them, Right and Left open and close submenus, and typing jumps to an item. Options and people can be picked with the arrow keys and Enter too.
- Favorites have the full page menu, F2 to rename and Delete to move to the Trash. Reorder them by dragging or with Alt+Up and Alt+Down.
- Revia opens on the page you had open last. To start on Home instead, change "Open on launch" under Settings > Desktop.
- Going back to a page returns to where you had scrolled, and a board or table opens on the view you used last.
- Untitled pages show their first line of text in lists. In a teamspace, search results show when a page was last edited.
- Muted and faint text is easier to read in every theme, and the editor uses the same font as the rest of the app. Code keeps its own font.
- The command that switches between light and dark goes back to the light and dark themes you used last.
- Buttons that delete permanently are red, and rows and buttons react when pressed.
- The keyboard shortcut list includes the whiteboard and starts with the section of the open page.

## Fixes

- The New button of a board or table no longer slides out of a narrow window.
- Renaming a page from its right-click menu no longer closes the field right away.
- Bring to front and send to back work on Turkish keyboards, where they used to go a page back or forward.
- Ctrl+Z no longer does nothing while a tooltip is showing.
- The saved position and zoom of deleted whiteboards are removed from the device.

# Revia v0.15.5

## Changes

- A page an AI agent edited shows a notice with an undo button. It takes back the agent's last edit and keeps what you changed in the meantime. Your own Ctrl+Z is not affected. This works for the five pages edited last, until Revia closes or you switch the teamspace.
- Agents connected over MCP can undo their own edits, rework a page in one step where either every edit is made or none, and move blocks without losing settings such as an image's width.
- Agents can look at several images in one call.
- Agents get a page's blocks without the same text repeated, so long pages take less of their context.

## Fixes

- An empty line at the end of a block no longer shows up as a stray `\` in Markdown exports and for agents.

## Notes

- Reconnect agents that are already running after the update, so they see the new tools.

# Revia v0.15.4

## Changes

- AI agents connected over MCP can see the images on a page, card or whiteboard, such as a screenshot in a task.

## Fixes

- "Could not save your latest changes on this device" no longer keeps coming back until a restart after a brief connection problem inside the app.
- Exports and images added by an agent no longer fail or get damaged after the same problem.
- Agents get pages in the same order as the sidebar.

## Notes

- Reconnect agents that are already running after the update, so they see the new tool.

# Revia v0.15.3

## Changes

- AI agents connected over MCP can do much more: edit the text of existing pages, add images, add or change many cards at once, move and reorder pages and cards, filter and sort by date and other values, and create databases, properties and views.
- Tags that do not exist yet are created when an agent uses them.
- Agents get a clickable link for the pages and cards they read or create.

## Fixes

- Agents that connect through the Revia command no longer fail when Revia is closed: their first tool call starts it in the tray.
- Long pages with non-English letters no longer break the connection to an agent.
- Tool calls made while Revia is starting wait for your notes to load.

## Notes

- Reconnect agents that are already running after the update, so they see the new tools.

# Revia v0.15.2

## Fixes

- Page and invite links you copy are now clickable in chats and emails. Clicking one opens Revia; links copied earlier still work.
- Images on a whiteboard can be copied: right-click one and choose **Copy image**.

# Revia v0.15.1

## Fixes

- Teammates' avatars show correctly next to their pointers on a whiteboard.
- Whiteboard tools stay on after you draw, so you can add several elements in a row. Click an element or press Esc to go back to selecting.

# Revia v0.15.0

## What's new

- **Whiteboards in teamspaces.** Create whiteboards in a teamspace and work on them together: notes, shapes, drawings and images sync to everyone.
- **Live pointers.** While teammates have the same whiteboard open, you see their pointers move on it with their avatars.

## Changes

- Moving local notes to a teamspace now moves whiteboards and their images too.
- Elements with images can be copied between whiteboards of different workspaces.

## Fixes

- Closing a note on a whiteboard without changing its text no longer overwrites what a teammate wrote in the meantime.

## Notes

- Images on whiteboards in a teamspace need relay 0.4.0 or later. Everything else works with older relays.
- Teammates need this version to see images on whiteboards in a teamspace.

# Revia v0.14.0

## What's new

- **Automatic updates.** Revia downloads new versions in the background and installs them when you quit, or right away when you restart from the banner. Turn this off in Settings → About to stay on your version until you choose to update.
- **Page links.** Copy a link to a page, card or row in a teamspace from its menu, or press Ctrl+Shift+C for the open page. The link opens the page in Revia for teammates who already have the teamspace on their device; it gives nobody access.
- **Notifications open their page.** Click a Windows notification while it is on screen to bring Revia back and open the page it is about.
- **Snap Layouts.** Hover over the maximize button on Windows 11 to choose a window layout.
- **Dark gray** is a new color for options and page icons.

## Changes

- The card or row that is open in the side peek is highlighted.
- Tooltips match the app's theme instead of using the Windows style.
- The taskbar shows unread items as a plain red dot that stays sharp on scaled displays.
- Browser shortcuts, such as reloading or printing the window, no longer work inside the app.

## Fixes

- Empty pages in the sidebar open and close with the arrow keys.
- A menu no longer jumps while it closes when its button is hidden.
- Release notes show inline code correctly.

## Notes

- Automatic updates start with this version, so updating to it from an older one still needs a click.

# Revia v0.13.0

## What's new

- **Command palette.** Type `>` in search (Ctrl+K or Ctrl+P) to run commands: create pages, boards, tables and whiteboards, open Meetings, the Archive or the Trash, switch the theme and more. Typing a name that matches no page offers to create it.
- **Keyboard shortcut list.** Press Ctrl+/ to see every shortcut, with a filter. Page menus show the shortcut next to their items.
- **Find in page.** Press Ctrl+F to find text on a page; Enter, F3 or Ctrl+G jump between matches. On a board or table, Ctrl+F filters it.
- **Back and forward.** Go back and forward between pages with Alt+Left and Alt+Right, Ctrl+[ and Ctrl+], or the arrows in the page header.
- **Page header actions.** A star marks the page as a favorite (Ctrl+Shift+F), and the **⋯** menu holds the page actions, a Full width switch, and when the page was created and edited, with its word and character count.
- **Notifications with undo.** Moving a page or rows to the Trash or the Archive shows a notification with Undo. Failed actions, such as a copy, export or template, now say so instead of failing silently.
- **Spell check setting.** Turn spell checking of page text on or off in Settings → Editor. Form fields no longer underline words.
- **Diagnostics.** Revia writes a log file. Settings → About can open the log folder and copy diagnostic info to include in a problem report.

## Changes

- When part of a page fails to show, Revia shows an error card with Try again and Go to Home instead of a blank window.
- The title bar dims when the window is inactive, and the close button uses the Windows 11 colour.
- The window has a minimum size, and header actions stay on one line.
- Long page titles wrap in the header and are shortened in the sidebar instead of widening it.
- A new database's table view fits without scrolling sideways.

## Fixes

- When saving on this device fails, Revia says so and retries, and it finishes pending writes before it quits.
- Clicks made while a page is opening are no longer lost.
- List items and slash menu shortcuts are capitalized by the app language, not the Windows language.
- The focus outline no longer shows on fields that hide it.

## Notes

- Revia now restricts what the app may load. Relays must use `https://`, or `http://` on `localhost`/`127.0.0.1`; a relay on plain `http://` at another address can no longer be reached. Images in pages load only over `https://`.

# Revia v0.12.0

## What's new

- **Whiteboards.** Add a whiteboard from **+** next to Pages: a free canvas with sticky notes, shapes, text, connectors, a pen, images and frames. Connectors curve and stay attached to the shapes they join. A floating format bar sets fonts, colors, bold, links and bulleted, numbered or checklist text; right-click for more, and zoom with the mouse wheel. Export the board or a selection as PNG. Whiteboards live on this device for now and do not sync to teamspaces yet.
- **Invite links.** Choose **Invite people…** in the teamspace menu to get a `revia://join` link. Clicking it opens Revia and joins the teamspace; it can also be pasted under **Join with invite link…**. The link holds no password: only people you add to the teamspace's repository on GitHub can open it.
- **Getting started guide.** New devices get a guide page with a short checklist. Add it again any time from Settings → About.
- **Keyboard navigation in boards and tables.** Move between cells and cards with the arrow keys, edit a cell, open a row or card, and move cards between columns. See Settings → Shortcuts.
- **Page tree keys.** F2 renames, Delete moves the page to the Trash, the menu key opens its menu, and typing jumps to a page by its first letters.
- **Tray and taskbar.** The tray menu can create a page and open search. The taskbar button shows the number of unread notifications and the progress of an update download.
- **150 more page icons**, sorted into groups.

## Changes

- The window title shows the open page.
- Pages show a loading skeleton when they take a moment to open, and empty boards, meetings and templates say what to do next.
- AI agents connected through MCP are told when their list of tools changes, for example after you turn Allow changes on or off in Settings.
- The whole sidebar scrolls as one, not just the page tree.

# Revia v0.11.0

## What's new

- **AI agents (MCP).** Revia can run a local MCP server, so AI agents such as Claude, Codex or Cursor can list, search and read your pages, query boards and tables, and work with tasks while Revia is running. It is off by default. Turn it on in Settings → AI agents and copy the HTTP or command (stdio) config shown there into your client.
- **Changes by agents.** With Allow changes on, agents can create and update rows, check and add checklist items, and create pages. Changes are recorded as yours, and Ctrl+Z never undoes an agent's edit.
- **Teamspaces for agents.** Agents can see your teamspaces and switch the app to another one.
- **Archive and Trash for agents.** A separate switch, off by default, lets agents archive pages and rows, move them to the Trash, restore them, and remove checklist items. Nothing is deleted permanently.

## Notes

- The MCP server only answers while Revia is open, including in the tray, and only on this computer. It refuses requests from web pages, so browser-based MCP clients cannot connect.

# Revia v0.10.0

## What's new

- **German and Spanish.** Revia is now available in English, German, Spanish, and Turkish. Choose a language from the new dropdown in Settings → Appearance.
- **Images in exports.** Exports now include uploaded images. Single-file HTML and PDF embed them, zip exports store them in an `images` folder, and a Markdown page with images exports as a zip. Importing restores the images.
- **Unused image retention.** Choose in Settings → Teamspace whether images that no page uses are kept for 1, 7, or 30 days before they are deleted.

## Changes

- The changelog opens in a dialog.
- Messages with counts use the correct plural forms in every language.
- The Home title bar no longer has its own background, and the sidebar sign-in button stays on one line.

## Fixes

- A new table row that the view's filters would hide opens right away instead of disappearing.
- Pages inside archived folders no longer appear in search or open as regular pages. Restore them from the Archive.
- Meetings stay editable after you move local notes into a teamspace.
- Folders moved into each other at the same time on two devices no longer disappear from the sidebar.
- An image the relay rejects no longer blocks later uploads.
- AVIF images from more apps are accepted.
- Pages keep loading when the relay's image storage fails.
- The editor keeps its content and undo history when the relay check confirms image support.

## Updating a self-hosted relay

Choosing an image retention period requires relay 0.3.0. Older relays keep unused images for 30 days. Redeploy the existing Cloudflare Worker with the v0.10.0 relay code, then choose **Check again** under Settings → Account and sync. [Relay code](https://github.com/schyro/revia/tree/v0.10.0/apps/relay)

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
