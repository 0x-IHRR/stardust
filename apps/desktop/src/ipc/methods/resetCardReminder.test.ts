import * as DateTime from "effect/DateTime";

import { describe, expect, it } from "vite-plus/test";

import { nextReminder, reminderCopy, type ReminderCard } from "./resetCardReminder.logic.ts";

const now = Date.parse("2026-12-11T12:00:00Z");
const minute = 60_000;
const hour = 60 * minute;
const stamp = (offset: number) => DateTime.formatIso(DateTime.makeUnsafe(now + offset));
const card: ReminderCard = {
  accountId: "one",
  alias: "Codex 81 号",
  cardId: "abc",
  expiresAt: stamp(20 * minute),
  windows: [{ usedPercent: 35, resetsAt: stamp(72 * hour) }],
};

describe("reset card reminders", () => {
  it("orders by earliest expiry and schedules twenty minutes before it", () => {
    const next = nextReminder([{ ...card, expiresAt: stamp(hour) }, card], now, new Set());
    expect(next?.card).toBe(card);
    expect(next?.due).toBe(now);
  });

  it("uses the same persisted digest after restart and isolates accounts", () => {
    const digest = nextReminder([card], now, new Set())!.key;
    const restored = new Set(JSON.parse(JSON.stringify([digest])) as string[]);
    expect(nextReminder([card], now + minute, restored)).toBeUndefined();
    expect(nextReminder([card, { ...card, accountId: "two" }], now, restored)?.card.accountId).toBe(
      "two",
    );
  });

  it("returns a missed reminder immediately and skips expired cards", () => {
    expect(nextReminder([card], now + minute, new Set())?.due).toBe(now);
    expect(nextReminder([card], now + 20 * minute, new Set())).toBeUndefined();
    expect(nextReminder([{ ...card, expiresAt: "" }], now, new Set())).toBeUndefined();
  });

  it.each([
    [35, 72, "use"],
    [20, 24, "use"],
    [35, 1, "soon"],
    [35, 2, "expiry"],
    [19, 24, "low"],
    [35, 12, "expiry"],
  ])("evaluates %s percent and %s hours as %s", (usedPercent, hours, judgment) => {
    expect(
      reminderCopy(
        { ...card, windows: [{ usedPercent, resetsAt: stamp(hours * hour) }] },
        Date.parse(card.expiresAt),
        now,
      ).judgment,
    ).toBe(judgment);
  });

  it("falls back to expiry with incomplete windows and suppresses email aliases", () => {
    const copy = reminderCopy(
      { ...card, alias: "private@example.invalid", windows: [{ usedPercent: 1 }] },
      Date.parse(card.expiresAt),
      now,
    );
    expect(copy.judgment).toBe("expiry");
    expect(copy.title).toBe("Codex的重置卡 20 分钟后过期");
  });
});
