import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import type { TimelineEntry } from "../../session-logic";

type Notice = Extract<OrchestrationV2TurnItem, { type: "system_notice" }>;
type Work = Extract<TimelineEntry, { kind: "work" }>;
export interface McpFailure {
  server: string;
  notice: Notice;
  messages: Set<string>;
  called: boolean;
}

function startupServer(item: Notice) {
  return (
    item.mcpSignIn?.server ?? /^MCP server (.+) failed to start\.?$/.exec(item.title ?? "")?.[1]
  );
}

// Build only a display projection. Older adapters persisted one notice per server.
export function groupMcpStartup(entries: readonly TimelineEntry[]): readonly TimelineEntry[] {
  const batches = new Map<string, { anchor: Work; failures: Map<string, McpFailure> }>();
  const notices = new Set<TimelineEntry>();
  const calls = new Map<string, string[]>();
  const key = (item: OrchestrationV2TurnItem) =>
    JSON.stringify([item.threadId, item.runId ?? item.providerTurnId]);
  for (const row of entries) {
    if (row.kind !== "work") continue;
    const item = row.entry.structuredPayload;
    if (item?.type === "dynamic_tool" && item.status === "failed" && item.toolName) {
      const id = key(item);
      const names = calls.get(id) ?? [];
      names.push(item.toolName);
      calls.set(id, names);
    }
    if (item?.type !== "system_notice") continue;
    const server = startupServer(item);
    if (!server) continue;
    const id = key(item);
    const batch = batches.get(id) ?? { anchor: row, failures: new Map<string, McpFailure>() };
    const failure = batch.failures.get(server) ?? {
      server,
      notice: item,
      messages: new Set<string>(),
      called: false,
    };
    failure.messages.add(item.message);
    if (item.mcpSignIn) failure.notice = item;
    batch.failures.set(server, failure);
    batches.set(id, batch);
    notices.add(row);
  }
  if (!batches.size) return entries;
  const replacements = new Map<TimelineEntry, TimelineEntry>();
  let previous: { signature: string; failures: Map<string, McpFailure> } | undefined;
  for (const [id, { anchor, failures }] of batches) {
    const list = [...failures.values()];
    for (const f of list)
      f.called =
        calls
          .get(id)
          ?.some(
            (name) => name.startsWith(f.server + ".") || name.startsWith("mcp__" + f.server + "__"),
          ) ?? false;
    const signature = JSON.stringify([
      list[0]!.notice.threadId,
      list.map((f) => JSON.stringify([f.server, !!f.notice.mcpSignIn])).sort(),
    ]);
    if (previous?.signature === signature && !list.some((f) => f.called)) {
      for (const f of list) {
        const retained = previous.failures.get(f.server)!;
        for (const message of f.messages) retained.messages.add(message);
        retained.notice = f.notice;
      }
      continue;
    }
    previous = { signature, failures };
    replacements.set(anchor, { ...anchor, entry: { ...anchor.entry, mcpFailures: list } });
  }
  return entries.flatMap((row) => replacements.get(row) ?? (notices.has(row) ? [] : [row]));
}
