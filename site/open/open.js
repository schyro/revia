// Shared links look like `<this page>#page?repo=…` or `#join?relay=…`. The part after `#`
// never reaches a server; this script turns it into the `revia://` link the app handles.
// Keep the format in step with apps/desktop/src/lib/web-link.ts. The app validates the values.
const KINDS = {
  page: { title: "Opening a page in Revia", message: (name) => `A page in ${name}.` },
  join: { title: "Opening an invite in Revia", message: (name) => `You were invited to ${name}.` },
};

function readLink() {
  const match = /^#(page|join)\?(.+)$/.exec(location.hash);
  if (!match) return null;
  const params = new URLSearchParams(match[2]);
  const name = params.get("name");
  if (!name) return null;
  return { kind: KINDS[match[1]], name, href: `revia://${match[1]}?${params}` };
}

function show() {
  const link = readLink();
  const button = document.getElementById("open");
  button.hidden = !link;
  document.getElementById("hint").hidden = !link;
  document.getElementById("title").textContent = link ? link.kind.title : "This link is incomplete";
  document.getElementById("message").textContent = link
    ? link.kind.message(link.name)
    : "Ask the person who sent it to copy the link again.";
  if (!link) {
    button.removeAttribute("href");
    return;
  }
  button.href = link.href;
  location.href = link.href;
}

window.addEventListener("hashchange", show);
show();
