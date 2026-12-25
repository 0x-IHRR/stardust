// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- Exercise the real reminder ledger with a temporary directory and a fake system clock.

import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";

import * as DesktopWindow from "../../window/DesktopWindow.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { RESET_CARD_REMINDER_CHANNEL } from "../channels.ts";
import { installResetCardReminder } from "./resetCardReminder.ts";

const native = vi.hoisted(() => ({
  directory: "",
  onClick: () => {},
  show: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { getPath: () => native.directory },
  Notification: class {
    static isSupported() {
      return true;
    }

    on(event: string, listener: () => void) {
      if (event === "click") native.onClick = listener;
    }

    show() {
      native.show();
    }

    close() {}
  },
}));

vi.mock("../../window/DesktopWindow.ts", async () => {
  const { Service } = await import("effect/Context");
  return { DesktopWindow: Service("test/DesktopWindow") };
});

it.skipIf(process.platform !== "darwin")(
  "persists reminders across desktop restarts and dispatches navigation on click",
  async () => {
    native.directory = mkdtempSync(join(tmpdir(), "reset-card-"));
    vi.useFakeTimers({ now: new Date("2026-12-11T12:00:00Z") });
    const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
    const action = vi.fn();
    const card = {
      accountId: "desk:codex-one",
      cardId: "private-card-id",
      alias: "Codex 81 号",
      expiresAt: "2026-12-11T12:21:00Z",
      windows: [{ usedPercent: 35, resetsAt: "2026-12-14T12:00:00Z" }],
    };

    const launch = (exercise: (send: (snapshot: unknown) => Promise<unknown>) => Promise<void>) =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            yield* installResetCardReminder();
            const handler = handlers.get(RESET_CARD_REMINDER_CHANNEL)!;
            yield* Effect.promise(() =>
              exercise(async (snapshot) => handler({ sender: { id: 1 } }, snapshot)),
            );
          }),
        ).pipe(
          Effect.provide(
            DesktopIpc.layerTest({
              handle: (channel, handler) => {
                handlers.set(channel, handler);
              },
              removeHandler: (channel) => {
                handlers.delete(channel);
              },
              on: vi.fn(),
              removeAllListeners: vi.fn(),
            }),
          ),
          Effect.provideService(DesktopWindow.DesktopWindow, {
            dispatchMenuAction: (value: string) =>
              Effect.sync(() => {
                action(value);
              }),
          } as unknown as DesktopWindow.DesktopWindow["Service"]),
        ),
      );
    try {
      await launch(async (send) => {
        await send([card, { ...card, cardId: "used-before-due" }]);
        await send([card]);
        expect(native.show).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(native.show).toHaveBeenCalledTimes(1);
        native.onClick();
        await vi.advanceTimersByTimeAsync(0);
        expect(action).toHaveBeenCalledExactlyOnceWith("reset-card:desk:codex-one");
      });
      const directory = join(native.directory, "reset-card-reminders");
      const names = readdirSync(directory);
      expect(names).toHaveLength(1);
      const record = readFileSync(join(directory, names[0]!), "utf8");
      expect(record).not.toContain(card.cardId);
      expect(JSON.parse(record)).toMatchObject({
        alias: card.alias,
        reminded: true,
        judgment: "use",
      });
      await launch(async (send) => {
        await send([card]);
        expect(native.show).toHaveBeenCalledTimes(1);
      });
    } finally {
      vi.useRealTimers();
      rmSync(native.directory, { recursive: true, force: true });
    }
  },
);
