/**
 * While a view transition runs (page navigation, theme change), Chromium hit-tests every
 * pointer event to <html>. The first click on a sidebar row navigates, which starts a page
 * transition, so the second click of a double-click never reaches the row and its
 * `onDoubleClick` (rename) does not fire. This replays such a double-click on the element
 * under the pointer once the transition has finished.
 */
export function installViewTransitionDoubleClick() {
  document.addEventListener(
    "dblclick",
    (event) => {
      const transition = document.activeViewTransition;
      if (!transition || event.target !== document.documentElement || !event.isTrusted) return;
      const { clientX, clientY, screenX, screenY } = event;
      void transition.finished.then(() => {
        const target = document.elementFromPoint(clientX, clientY);
        if (!target || target === document.documentElement) return;
        target.dispatchEvent(
          new MouseEvent("dblclick", { bubbles: true, cancelable: true, composed: true, detail: 2, clientX, clientY, screenX, screenY }),
        );
      });
    },
    true,
  );
}
