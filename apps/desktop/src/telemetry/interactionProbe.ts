// @effect-diagnostics globalTimers:off -- Electron input can stop before the renderer runs any JS.
import type { IpcMainEvent, MouseInputEvent, WebContents } from "electron";

export const probeChannel = "desktop:interaction-probe";
const targets = [
  "other",
  "button",
  "a",
  "input",
  "textarea",
  "div",
  "span",
  "video",
  "img",
  "body",
  "html",
  "canvas",
  "dialog",
];
const surfaces = ["other", "chat", "chat-panel", "dialog", "settings"];
export function safeHit(raw: unknown) {
  if (!Array.isArray(raw)) return null;
  const [tag, surface, inert, overlay, blocked, drag, hidden, recentDown] = raw as unknown[];
  return {
    tag: typeof tag === "string" && targets.includes(tag) ? tag : "other",
    surface: typeof surface === "string" && surfaces.includes(surface) ? surface : "other",
    inert: inert === true,
    overlay: overlay === true,
    blocked: blocked === true,
    drag: drag === true,
    hidden: hidden === true,
    recentDown: recentDown === true,
  };
}
export interface ProbeRecord {
  phase: "frame" | "timeout" | "inspect" | "unresponsive" | "responsive";
  elapsedMs: number | null;
  hit: ReturnType<typeof safeHit>;
  sequence: number;
}

// Input is observed in the browser process. No capturePage, continuous frame
// subscriptions, polling or DOM text. A second rAF is a paint opportunity only.
export function observeInteraction(wc: WebContents, write: (record: ProbeRecord) => void) {
  let sequence = 0;
  let start = -Infinity;
  let lastNormal = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hit: ReturnType<typeof safeHit> = null;
  let expired = false;
  const elapsed = () => Math.round(performance.now() - start);
  const report = (phase: ProbeRecord["phase"]) =>
    write({
      phase,
      sequence,
      hit,
      elapsedMs: timer || expired ? elapsed() : null,
    });
  function reset() {
    clearTimeout(timer);
    timer = undefined;
    expired = false;
    hit = null;
  }
  function mouse(_: unknown, input: MouseInputEvent) {
    if (input.type !== "mouseDown" || timer || elapsed() < 500) return;
    start = performance.now();
    hit = null;
    expired = false;
    const id = ++sequence;
    const send = (inspect: boolean) => {
      try {
        const scale = wc.getZoomFactor();
        wc.send(probeChannel, id, input.x / scale, input.y / scale, inspect);
      } catch {
        /* Window closed during dispatch. */
      }
    };
    timer = setTimeout(() => {
      expired = true;
      timer = undefined;
      report("timeout");
      send(true);
    }, 1200);
    send(false);
  }
  function reply(event: IpcMainEvent, channel: string, id: unknown, phase: unknown, raw: unknown) {
    if (channel !== probeChannel || id !== sequence || event.senderFrame !== wc.mainFrame) return;
    if (phase === "inspect" && expired) {
      hit = safeHit(raw);
      report("inspect");
      expired = false;
    } else if (phase === "hit" && timer) {
      hit = safeHit(raw);
    } else if (phase === "frame" && timer) {
      const now = performance.now();
      const suspect =
        hit && (hit.blocked || hit.inert || hit.drag || hit.overlay || !hit.recentDown);
      if (elapsed() >= 300 || now - lastNormal >= (suspect ? 5000 : 60000)) {
        report("frame");
        lastNormal = now;
      }
      reset();
    }
  }
  const stalled = () => report("unresponsive");
  const recovered = () => report("responsive");
  wc.on("before-mouse-event", mouse);
  wc.on("ipc-message", reply);
  wc.on("unresponsive", stalled);
  wc.on("responsive", recovered);
  wc.on("did-navigate", reset);
  return () => {
    reset();
    wc.off("before-mouse-event", mouse);
    wc.off("ipc-message", reply);
    wc.off("unresponsive", stalled);
    wc.off("responsive", recovered);
    wc.off("did-navigate", reset);
  };
}
