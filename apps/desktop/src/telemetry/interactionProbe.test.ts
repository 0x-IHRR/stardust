import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { describe, expect, it, vi } from "vite-plus/test";
import { observeInteraction, probeChannel, safeHit, type ProbeRecord } from "./interactionProbe.ts";

describe("interaction probe", () => {
  it("filters untrusted fields even from the main frame", () => {
    const hit = safeHit(["private-tag", "/private", "yes", true, false, {}, null, 1, "private"]);
    expect(JSON.stringify(hit)).not.toContain("private");
    expect(hit?.inert).toBe(false);
    expect(hit?.overlay).toBe(true);
  });
  it("records independently on timeout and removes listeners", () => {
    vi.useFakeTimers();
    try {
      const wc = Object.assign(new EventEmitter(), {
        mainFrame: {},
        getZoomFactor: () => 1,
        send: vi.fn(),
      });
      const rows: ProbeRecord[] = [];
      const stop = observeInteraction(wc as unknown as WebContents, (r) => rows.push(r));
      wc.emit("before-mouse-event", {}, { type: "mouseDown", x: 1, y: 2 });
      wc.emit("ipc-message", { senderFrame: {} }, probeChannel, 1, "frame");
      vi.advanceTimersByTime(1201);
      expect(rows.map((r) => r.phase)).toEqual(["timeout"]);
      wc.emit("ipc-message", { senderFrame: wc.mainFrame }, probeChannel, 1, "inspect", [
        "div",
        "chat",
        true,
      ]);
      expect(rows[1]?.hit?.inert).toBe(true);
      wc.emit("unresponsive");
      expect(rows[2]?.phase).toBe("unresponsive");
      stop();
      expect(wc.eventNames()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
