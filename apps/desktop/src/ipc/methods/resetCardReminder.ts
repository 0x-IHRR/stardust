// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off globalConsole:off -- Native notification callbacks and the atomic reminder ledger run in Electron main.

import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import * as DesktopWindow from "../../window/DesktopWindow.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { RESET_CARD_REMINDER_CHANNEL } from "../channels.ts";
import {
  nextReminder,
  reminderCopy,
  ResetCardSnapshot,
  type ReminderCard,
} from "./resetCardReminder.logic.ts";

export const installResetCardReminder = Effect.fn("desktop.ipc.installResetCardReminder")(
  function* () {
    const ipc = yield* DesktopIpc.DesktopIpc;
    const window = yield* DesktopWindow.DesktopWindow;
    const context = yield* Effect.context<never>();
    const run = Effect.runPromiseWith(context);
    let cards: readonly ReminderCard[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const visible = new Set<Electron.Notification>();
    const folder = () => join(Electron.app.getPath("userData"), "reset-card-reminders");

    function schedule() {
      clearTimeout(timer);
      try {
        const directory = folder();
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        const seen = new Set(readdirSync(directory));
        while (true) {
          const now = Date.now();
          const pending = nextReminder(cards, now, seen);
          if (!pending) return;
          if (pending.due > now) {
            timer = setTimeout(schedule, Math.min(pending.due - now, 2_147_483_647));
            return;
          }
          const { card, expiry, key } = pending;
          const { title, body, alias, judgment } = reminderCopy(card, expiry, now);
          const notification = new Electron.Notification({ title, body });
          try {
            writeFileSync(
              join(directory, key),
              JSON.stringify({
                alias,
                cardDigest: key,
                expiresAt: card.expiresAt,
                reminded: true,
                judgment,
              }),
              { flag: "wx", mode: 0o600 },
            );
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
            seen.add(key);
            continue;
          }
          seen.add(key);
          visible.add(notification);
          notification.on("click", () => {
            void run(window.dispatchMenuAction(`reset-card:${card.accountId}`)).catch(() =>
              console.warn("Could not open the reset card account"),
            );
          });
          const forget = () => {
            visible.delete(notification);
          };
          notification.on("close", forget);
          notification.on("failed", forget);
          notification.show();
        }
      } catch {
        console.warn("Could not schedule a reset card reminder");
      }
    }

    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: RESET_CARD_REMINDER_CHANNEL,
        payload: ResetCardSnapshot,
        result: Schema.Void,
        handler: (snapshot) =>
          Effect.sync(() => {
            if (process.platform !== "darwin" || !Electron.Notification.isSupported()) return;
            cards = snapshot;
            schedule();
          }),
      }),
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        clearTimeout(timer);
        for (const notification of visible) notification.close();
      }),
    );
  },
);
