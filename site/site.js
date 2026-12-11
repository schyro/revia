function setupReveals() {
  if (!("IntersectionObserver" in window)) return;

  const observer = new IntersectionObserver((entries) => {
    entries.forEach(({ isIntersecting, target }) => {
      if (!isIntersecting) return;
      target.classList.remove("is-pending");
      if (!target.matches(":focus-within")) target.classList.add("is-visible");
      observer.unobserve(target);
    });
  }, { rootMargin: "-36px 0px" });

  // Keep content that is already on screen visible on load.
  const belowViewport = Array.from(document.querySelectorAll("[data-reveal]")).filter(
    (element) => element.getBoundingClientRect().top >= window.innerHeight,
  );
  belowViewport.forEach((element) => {
    element.classList.add("is-pending");
    observer.observe(element);
  });
}

function setupScreenshotDialog() {
  const dialog = document.getElementById("screenshot-dialog");
  if (typeof dialog.showModal !== "function") return;

  const image = document.getElementById("screenshot-image");
  const title = document.getElementById("screenshot-title");
  const originalLink = dialog.querySelector(".original-link");

  document.querySelectorAll("[data-screenshot]").forEach((link) => {
    link.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      image.src = link.href;
      image.alt = link.querySelector("img").alt;
      title.textContent = link.dataset.screenshot;
      originalLink.href = link.href;
      dialog.showModal();
    });
  });

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
}

setupReveals();
setupScreenshotDialog();

// Keep the releases page as a fallback if GitHub's API is unavailable.
fetch("https://api.github.com/repos/schyro/revia/releases/latest")
  .then((response) => (response.ok ? response.json() : Promise.reject(response.status)))
  .then((release) => {
    const exe = (release.assets || []).find((asset) => /\.exe$/i.test(asset.name));
    if (exe) {
      document.querySelectorAll("a.download").forEach((link) => { link.href = exe.browser_download_url; });
    }
    const date = new Date(release.published_at).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
    document.getElementById("release-meta").textContent =
      `Version ${release.tag_name.replace(/^v/, "")} · ${date} · Free and open source`;
  })
  .catch(() => {});
