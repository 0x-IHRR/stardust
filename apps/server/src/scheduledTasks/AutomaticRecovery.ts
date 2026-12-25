import * as DateTime from "effect/DateTime";
import type { ScheduledTask, ScheduledTaskSchedule } from "@t3tools/contracts";

const day = 86400000;
export function catchUpSlot(schedule: ScheduledTaskSchedule, lateMs: number) {
  return (
    lateMs > 600000 &&
    ((schedule.type === "fixed_time" && new Set(schedule.weekdays).size === 1) ||
      (schedule.type === "interval" && schedule.everyMs >= 7 * day))
  );
}
export function shouldSkipOfflineSlot(schedule: ScheduledTaskSchedule, lateMs: number) {
  if (lateMs <= 600000) return false;
  if (schedule.type === "interval") return schedule.everyMs >= day && schedule.everyMs < 7 * day;
  return schedule.type === "fixed_time" && new Set(schedule.weekdays).size !== 1;
}

// A network error after dispatch is ambiguous, even when the provider says it is retryable.
// Only failures from read-only launch stages or a refused thread lookup qualify.
export function refusedBeforeDispatch(error: unknown) {
  if (!error || typeof error !== "object" || !("_tag" in error)) return false;
  if (error._tag === "ThreadManagementThreadNotFoundError") return true;
  if (
    error._tag !== "ThreadLaunchError" ||
    !("operation" in error) ||
    !["resolve-project", "read-receipt"].includes(String(error.operation)) ||
    !("cause" in error)
  )
    return false;
  const cause = error.cause;
  const code = cause && typeof cause === "object" && "code" in cause ? cause.code : null;
  return (
    /^(ECONNREFUSED|EAI_AGAIN|ENETUNREACH|ETIMEDOUT|ECONNRESET|503)$/.test(String(code)) ||
    /network (?:error|unreachable)|service unavailable|session (?:not open|unavailable)/i.test(
      String(cause),
    )
  );
}

export function retrySlot(
  task: Pick<ScheduledTask, "enabled" | "lastRunError" | "schedule">,
  now: number,
  regular: string | null,
) {
  if (!task.enabled || task.schedule.type === "webhook") return null;
  const previous = Number(/^等待自动重试（([12])\/2）$/.exec(task.lastRunError ?? "")?.[1] ?? 0);
  if (previous >= 2) return null;
  const at = now + (previous === 0 ? 60000 : 300000);
  if (regular && Date.parse(regular) <= at) return null;
  return {
    at: DateTime.formatIso(DateTime.makeUnsafe(at)),
    label: `等待自动重试（${previous + 1}/2）`,
  };
}

// A dropped connection or a timeout can follow a successful external operation.
// Require a pre-connect refusal AND a complete turn with no activity beyond the prompt/error.
export function safeTransportRefusal(
  failure: { class: string; code: string | null; retryable: boolean | null } | null,
  items: readonly { type: string }[],
) {
  return (
    !!failure &&
    failure.retryable === true &&
    failure.class === "transport_error" &&
    ["ECONNREFUSED", "EAI_AGAIN", "ENETUNREACH"].includes(failure.code ?? "") &&
    items.some((i) => i.type === "user_message") &&
    items.some((i) => i.type === "error") &&
    items.every((i) => i.type === "user_message" || i.type === "error")
  );
}
