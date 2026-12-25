import { it, expect } from "vite-plus/test";
import {
  safeTransportRefusal,
  refusedBeforeDispatch,
  retrySlot,
  shouldSkipOfflineSlot,
} from "./AutomaticRecovery.ts";

it("skips daily slots, keeps a weekly slot and observes the grace period", () => {
  const daily = { type: "fixed_time" as const, timeOfDay: "09:00" };
  expect(shouldSkipOfflineSlot(daily, 600001)).toBe(true);
  expect(shouldSkipOfflineSlot(daily, -1)).toBe(false);
  expect(shouldSkipOfflineSlot({ ...daily, weekdays: [2] }, 864000000)).toBe(false);
  expect(shouldSkipOfflineSlot({ type: "interval", everyMs: 86400000 }, 600001)).toBe(true);
  expect(shouldSkipOfflineSlot({ type: "interval", everyMs: 604800000 }, 600001)).toBe(false);
});
it("reconstructs the two retry slots from persisted task data", () => {
  const task = {
    enabled: true,
    lastRunError: null,
    schedule: { type: "interval" as const, everyMs: 86400000 },
  };
  const one = retrySlot(task, 0, null)!;
  expect(Date.parse(one.at)).toBe(60000);
  const two = retrySlot({ ...task, lastRunError: one.label }, 60000, null)!;
  expect(Date.parse(two.at)).toBe(360000);
  expect(retrySlot({ ...task, lastRunError: two.label }, 360000, null)).toBeNull();
  expect(retrySlot({ ...task, enabled: false }, 0, null)).toBeNull();
  expect(retrySlot(task, 0, "1970-01-01T00:00:45.000Z")).toBeNull();
});
it("never replays an uncertain dispatch, a setup script or an unclassified failure", () => {
  const e = {
    _tag: "ThreadLaunchError",
    operation: "resolve-project",
    cause: { code: "ECONNREFUSED" },
  };
  expect(refusedBeforeDispatch(e)).toBe(true);
  expect(refusedBeforeDispatch({ _tag: "ThreadManagementThreadNotFoundError" })).toBe(true);
  for (const operation of [
    "dispatch-message",
    "release-run",
    "run-setup-script",
    "provision-worktree",
  ])
    expect(refusedBeforeDispatch({ ...e, operation })).toBe(false);
  expect(refusedBeforeDispatch(new Error("network error"))).toBe(false);
});

it("requires both a refused connection and a pristine turn", () => {
  const failure = { class: "transport_error", code: "ECONNREFUSED", retryable: true };
  const items = [{ type: "user_message" }, { type: "error" }];
  expect(safeTransportRefusal(failure, items)).toBe(true);
  expect(safeTransportRefusal(failure, [])).toBe(false);
  expect(safeTransportRefusal({ ...failure, code: "ETIMEDOUT" }, items)).toBe(false);
  expect(safeTransportRefusal(failure, [...items, { type: "tool_call" }])).toBe(false);
});
