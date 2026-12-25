// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- Synchronous digest and local-time display for native notifications.

import { createHash } from "node:crypto";
import * as Schema from "effect/Schema";

export const ResetCardSnapshot = Schema.Array(
  Schema.Struct({
    accountId: Schema.String,
    alias: Schema.String,
    cardId: Schema.String,
    expiresAt: Schema.String,
    windows: Schema.Array(
      Schema.Struct({
        usedPercent: Schema.Number,
        resetsAt: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
);
export type ReminderCard = (typeof ResetCardSnapshot.Type)[number];

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function nextReminder(
  cards: readonly ReminderCard[],
  now: number,
  seen: ReadonlySet<string>,
) {
  return cards
    .flatMap((card) => {
      const expiry = Date.parse(card.expiresAt);
      const key = createHash("sha256")
        .update(JSON.stringify([card.accountId, card.cardId]))
        .digest("hex");
      return expiry > now && !seen.has(key)
        ? [{ card, expiry, key, due: expiry - 20 * MINUTE }]
        : [];
    })
    .sort((a, b) => a.expiry - b.expiry)[0];
}

export function reminderCopy(card: ReminderCard, expiry: number, now: number) {
  const minutes = Math.ceil((expiry - now) / MINUTE);
  const alias = card.alias && !card.alias.includes("@") ? card.alias : "Codex";
  const title = `${alias}的重置卡 ${minutes} 分钟后过期`;
  const windows = card.windows.map((window) => ({
    used: window.usedPercent,
    remaining: Date.parse(window.resetsAt ?? "") - now,
  }));
  const long = windows
    .filter(({ used, remaining }) => used >= 20 && remaining >= DAY)
    .sort((a, b) => b.used - a.used || b.remaining - a.remaining)[0];
  let judgment = "expiry";
  let body = `到期时间 ${new Date(expiry).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`;
  if (
    windows.length &&
    windows.every(({ remaining }) => Number.isFinite(remaining) && remaining > 0)
  ) {
    if (long) {
      judgment = "use";
      body = `已用 ${Math.round(long.used)}%，离刷新还有 ${Math.floor(long.remaining / DAY)} 天，建议现在用`;
    } else if (windows.every(({ remaining }) => remaining < 2 * HOUR)) {
      judgment = "soon";
      const closest = Math.min(...windows.map(({ remaining }) => remaining));
      const wait = closest < HOUR ? `${Math.ceil(closest / MINUTE)} 分钟` : "1 小时";
      body = `再过 ${wait}额度会自然刷新，可以不用`;
    } else if (windows.every(({ used }) => used < 20)) {
      judgment = "low";
      body = "额度几乎没用，用了收获不大";
    }
  }
  return { title, body, alias, judgment };
}
