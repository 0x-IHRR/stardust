import type { IpcRenderer } from "electron";
import { probeChannel } from "./interactionProbe.ts";

export function installInteractionProbe(ipc: IpcRenderer) {
  let lastDown = -Infinity;
  window.addEventListener(
    "mousedown",
    (e) => {
      if (e.isTrusted) lastDown = performance.now();
    },
    { capture: true, passive: true },
  );
  ipc.on(probeChannel, (_, id: number, x: number, y: number, inspect: boolean) => {
    const started = performance.now();
    const snapshot = () => {
      const el = document.elementFromPoint(x, y);
      const style = el && getComputedStyle(el);
      const dialog = !!document.querySelector(
        'dialog[open],[role="dialog"]:not([hidden]),[aria-modal="true"]',
      );
      const surface = dialog
        ? "dialog"
        : document.querySelector(".messages-timeline-scroll")
          ? document.querySelector('[data-right-panel-toggle][aria-pressed="true"]')
            ? "chat-panel"
            : "chat"
          : location.pathname.includes("/settings")
            ? "settings"
            : "other";
      return [
        el?.localName,
        surface,
        !!el?.closest("[inert]") ||
          !!document.querySelector(
            "#root[inert],.messages-timeline-scroll[inert], [inert] .messages-timeline-scroll",
          ),
        dialog ||
          !!el?.closest('[data-slot*="backdrop"],[data-slot*="overlay"]') ||
          style?.position === "fixed",
        !!document.body && getComputedStyle(document.body).pointerEvents === "none",
        style?.getPropertyValue("-webkit-app-region") === "drag",
        document.hidden,
        lastDown >= started - 500,
      ];
    };
    if (inspect) {
      ipc.send(probeChannel, id, "inspect", snapshot());
      return;
    }
    requestAnimationFrame(() => {
      ipc.send(probeChannel, id, "hit", snapshot());
      requestAnimationFrame(() => ipc.send(probeChannel, id, "frame"));
    });
  });
}
