import type { OrgBot, OrgDuty, OrgSnapshot, ScheduledTask } from "@t3tools/contracts";

import { dutyWakeLabel, threadOrgContext } from "../organization/orgLogic";
import type { MascotState } from "./assistantMascotState";

/**
 * Pure derivations for the 团队 list and the right card: a Bot's one-word state, whether a
 * conversation already shows a decision, and short times for duties and scheduled tasks.
 */

/**
 * The one-word state on a Bot's sidebar row: 「1 等你」「等你拍板」「在做」「09:30」「空闲」.
 */
export function botShortState(
  bot: OrgBot,
  snapshot: OrgSnapshot,
  nowMs: number,
  state: MascotState = "idle",
): string {
  const waiting = snapshot.decisions.filter(
    (decision) => decision.botId === bot.id && decision.status === "open",
  );
  if (waiting.length > 1) return `${waiting.length} 等你`;
  if (waiting.length === 1) {
    return bot.isChief ? "1 等你" : waiting[0]!.kind === "help" ? "等你动手" : "等你拍板";
  }
  if (state === "waiting") return "等你";
  if (state === "working") return "在做";
  if (state === "done") return "刚完成";
  if (snapshot.workItems.some((item) => item.botId === bot.id && item.status === "queued"))
    return "排队中";
  const next = snapshot.duties
    .filter((duty) => duty.botId === bot.id && duty.active && duty.nextWakeAt)
    .toSorted((a, b) => Date.parse(a.nextWakeAt!) - Date.parse(b.nextWakeAt!))[0];
  return next ? dutyTime(next, nowMs) : "空闲";
}

/** True when the thread's conversation shows this decision's card (so no sheet is needed). */
export function threadHoldsDecision(
  snapshot: OrgSnapshot,
  threadId: string,
  decisionId: string,
): boolean {
  const context = threadOrgContext(snapshot, threadId);
  return context?.decisions.some((decision) => decision.id === decisionId) ?? false;
}

// ── 定时 ────────────────────────────────────────────────────────────────────────────────────

function hhmm(ms: number): string {
  const date = new Date(ms);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** A duty's time in the panel: 「01:00」, 「每 6 小时」, 「已暂停」. */
export function dutyTime(duty: OrgDuty, nowMs: number): string {
  if (!duty.active) return "已暂停";
  if (duty.schedule.type === "fixed_time") return duty.schedule.timeOfDay;
  return dutyWakeLabel(duty, nowMs);
}

const WEEKDAY = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

/** A scheduled task's time in the panel: 「18:00」, 「每周一」, 「每 2 小时」, 「已暂停」. */
export function taskTime(task: Pick<ScheduledTask, "enabled" | "schedule" | "nextRunAt">): string {
  if (!task.enabled) return "已暂停";
  const schedule = task.schedule;
  switch (schedule.type) {
    case "fixed_time": {
      const days = schedule.weekdays ?? [];
      if (days.length === 1) return `每${WEEKDAY[days[0]!]}`;
      return schedule.timeOfDay;
    }
    case "interval": {
      const minutes = schedule.everyMs / 60_000;
      if (minutes < 60) return `每 ${Math.max(1, Math.round(minutes))} 分钟`;
      const hours = minutes / 60;
      return hours >= 24 ? `每 ${Math.round(hours / 24)} 天` : `每 ${Math.round(hours)} 小时`;
    }
    case "once": {
      const at = Date.parse(schedule.runAt);
      return Number.isFinite(at)
        ? `${new Date(at).getMonth() + 1}/${new Date(at).getDate()} ${hhmm(at)}`
        : "一次";
    }
    default:
      return "触发时";
  }
}

/** Duties run as scheduled tasks under this prefix; the 定时任务 list leaves them to 长期职责. */
export const ORG_DUTY_TASK_PREFIX = "org-duty:";

export function isDutyTask(task: Pick<ScheduledTask, "id">): boolean {
  return task.id.startsWith(ORG_DUTY_TASK_PREFIX);
}

/** The scheduled task that wakes a duty, for 「现在跑一次」. */
export function dutyTaskId(dutyId: string): string {
  return `${ORG_DUTY_TASK_PREFIX}${dutyId}`;
}
