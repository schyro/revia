/**
 * Chat apps and mail clients only make https addresses clickable, so links are shared as
 * `<WEB_LINK_BASE>#page?…` or `#join?…`. That page (`site/open/`) opens the matching
 * `revia://` link. Everything after `#` stays in the browser, so the website's host never
 * sees repo names or page ids.
 */
export const WEB_LINK_BASE = "https://schyro.github.io/revia/open/";

const APP_LINK_BASE = "revia://";

/** The clickable form of a `revia://` link. */
export function toWebLink(appLink: string): string {
  return `${WEB_LINK_BASE}#${appLink.slice(APP_LINK_BASE.length)}`;
}

/** Turns the web form back into a `revia://` link; any other text is only trimmed. */
export function toAppLink(text: string): string {
  const raw = text.trim();
  const prefix = `${WEB_LINK_BASE}#`;
  return raw.startsWith(prefix) ? APP_LINK_BASE + raw.slice(prefix.length) : raw;
}
