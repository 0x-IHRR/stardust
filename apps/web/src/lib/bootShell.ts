/** How long the boot layer takes to fade; mirrors the transition on #boot-shell in index.html. */
export const BOOT_FADE_MS = 200;

/**
 * Hands the window over from the boot layer to the app: the layer fades out over BOOT_FADE_MS
 * and is then removed, while the sidebar and content plane fade in (`data-app-entering`, see
 * skins.css). Reduced motion removes it at once.
 */
export function dismissBootShell(): void {
  if (typeof document === "undefined") return;
  const shell = document.getElementById("boot-shell");
  if (!shell || shell.hasAttribute("data-leaving")) return;
  // A failed start keeps its error screen up.
  if (shell.querySelector("#boot-error")) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    shell.remove();
    return;
  }
  const root = document.documentElement;
  root.dataset.appEntering = "";
  shell.setAttribute("data-leaving", "");
  setTimeout(() => {
    shell.remove();
    delete root.dataset.appEntering;
  }, BOOT_FADE_MS + 40);
}
