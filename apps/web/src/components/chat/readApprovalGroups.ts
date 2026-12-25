import type {
  ThreadPendingApproval,
  ChildThreadApproval,
} from "@t3tools/client-runtime/state/thread-requests";

// Only the provider's typed file reads can share an answer. Never classify shell
// commands by their prompt or extend an approval to future requests.
export function readApprovalGroups(entries: readonly ChildThreadApproval[]) {
  const groups: ChildThreadApproval[][] = [];
  const reads = new Map<string, ChildThreadApproval[]>();
  for (const entry of entries) {
    const { approval: a, thread } = entry;
    const scope = readScope(a);
    if (!scope) {
      groups.push([entry]);
      continue;
    }
    const key = JSON.stringify([thread.environmentId, thread.threadId, scope]);
    const group = reads.get(key);
    if (group) group.push(entry);
    else {
      const first = [entry];
      reads.set(key, first);
      groups.push(first);
    }
  }
  return groups;
}

export function readScope(a: ThreadPendingApproval) {
  if (
    a.requestKind !== "file-read" ||
    !a.readNodeId ||
    !a.detail?.trim() ||
    a.responseCapability !== "live" ||
    a.fullAccessOverride ||
    a.pushHooks ||
    a.appName ||
    a.supportsFeedback ||
    (a.options &&
      (!a.options.some((o) => o.decision === "accept") ||
        a.options.some((o) => o.warning) ||
        !a.options.some((o) => o.decision === "decline")))
  ) {
    return null;
  }
  return JSON.stringify([a.readNodeId, a.options]);
}
