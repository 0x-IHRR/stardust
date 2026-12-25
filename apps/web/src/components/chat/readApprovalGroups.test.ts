import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { it, expect } from "vite-plus/test";
import { readApprovalGroups } from "./readApprovalGroups";
it("groups only live file reads from the same environment, thread and node", () => {
  const entry = (id: string, overrides: object = {}, thread = "worker", env = "local") =>
    ({
      thread: { environmentId: env, threadId: thread },
      title: "Task",
      approval: {
        requestId: id,
        readNodeId: "node",
        responseCapability: "live",
        requestKind: "file-read",
        detail: id,
        ...overrides,
      },
    }) as unknown as ChildThreadApproval;
  const groups = readApprovalGroups([
    entry("a"),
    entry("write", { requestKind: "file-change" }),
    entry("b"),
    entry("shell", { requestKind: "command" }),
    entry("network", { requestKind: "network" }),
    entry("c", {}, "other"),
    entry("d", {}, "worker", "remote"),
    entry("e", { readNodeId: "other" }),
    entry("f", { fullAccessOverride: {} }),
    entry("g", { responseCapability: "not_resumable" }),
    entry("h", { options: [{ decision: "acceptForSession" }] }),
  ]);
  expect(groups.map((group) => group.map((e) => e.approval.requestId))).toEqual([
    ["a", "b"],
    ["write"],
    ["shell"],
    ["network"],
    ["c"],
    ["d"],
    ["e"],
    ["f"],
    ["g"],
    ["h"],
  ]);
});
