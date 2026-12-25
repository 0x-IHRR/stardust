import { expect, it } from "vite-plus/test";
import type { TimelineEntry } from "../../session-logic";
import { groupMcpStartup } from "./mcpStartup";

function notice(runId: string, server: string, login = false, message = "timeout"): TimelineEntry {
  const id = runId + server;
  return {
    kind: "work",
    id,
    createdAt: "",
    entry: {
      id,
      createdAt: "",
      tone: "info",
      itemType: "system_notice",
      label: message,
      structuredPayload: {
        type: "system_notice",
        title: "MCP server " + server + (login ? " needs a sign-in" : " failed to start"),
        runId,
        threadId: "chat",
        message,
        ...(login ? { mcpSignIn: { server } } : {}),
      } as never,
    },
  };
}
function groups(entries: TimelineEntry[]) {
  return groupMcpStartup(entries).flatMap((row) =>
    row.kind === "work" && row.entry.mcpFailures
      ? [row.entry.mcpFailures.map((f) => f.server)]
      : [],
  );
}
it("combines old startup notices without changing their payloads", () => {
  const old = [notice("1", "a"), notice("1", "b")];
  const copy = structuredClone(old);
  expect(groups(old)).toEqual([["a", "b"]]);
  expect(old).toEqual(copy);
});
it("suppresses a reordered set, retains new diagnostics, and shows changes", () => {
  const rows = groupMcpStartup([
    notice("1", "a"),
    notice("1", "b"),
    notice("2", "b"),
    notice("2", "a", false, "DNS error"),
    notice("3", "a"),
  ]);
  expect(rows).toHaveLength(2);
  expect(JSON.stringify(rows[0])).toContain("DNS error");
  expect(JSON.stringify(rows[0])).toContain("timeout");
});
it("surfaces a new sign-in requirement even if the server name is unchanged", () => {
  expect(groups([notice("1", "a"), notice("2", "a", true)])).toEqual([["a"], ["a"]]);
});
it("keeps a failed call actionable when startup errors repeat", () => {
  const call = {
    kind: "work",
    entry: {
      structuredPayload: {
        type: "dynamic_tool",
        threadId: "chat",
        runId: "2",
        toolName: "a.search",
        status: "failed",
      },
    },
  } as TimelineEntry;
  const rows = groupMcpStartup([notice("1", "a"), notice("2", "a"), call]);
  expect(rows).toHaveLength(3);
  expect(rows[1]?.kind === "work" && rows[1].entry.mcpFailures?.[0]?.called).toBe(true);
});
