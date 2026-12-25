import type { OrgBot, OrgSnapshot } from "@t3tools/contracts";

import { isWorking, workThreadKey, type WorkThread } from "./workdeskLogic";

type MascotId = "xingbao" | "fabanguan" | "zhubian" | "xunjian" | "default";

const mascotByBotId = new Map<string, MascotId>([
  ["bot-chief", "xingbao"],
  ["bot-release", "fabanguan"],
  ["bot-media", "zhubian"],
  ["bot-radar", "xunjian"],
  ["xingbao", "xingbao"],
  ["fabanguan", "fabanguan"],
  ["zhubian", "zhubian"],
  ["xunjian", "xunjian"],
]);

export function mascotId(bot: Pick<OrgBot, "id" | "isChief">) {
  return bot.isChief ? "xingbao" : (mascotByBotId.get(bot.id) ?? "default");
}

export const mascotStates = ["idle", "done", "working", "waiting"] as const;
export type MascotState = (typeof mascotStates)[number];

export function threadNeedsUser(
  thread: Pick<
    WorkThread,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "hasActionableProposedPlan"
    | "pendingSubagentRequest"
  >,
): boolean {
  return Boolean(
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.hasActionableProposedPlan ||
    thread.pendingSubagentRequest,
  );
}

const DONE_WINDOW = 10 * 60_000;

export function assistantMascotStates(
  snapshot: Pick<OrgSnapshot, "workItems" | "duties" | "decisions">,
  threads: readonly WorkThread[],
  owners: ReadonlyMap<string, string>,
  now: number,
): ReadonlyMap<string, MascotState> {
  const states = new Map<string, MascotState>();
  const threadOwners = new Map<string, string>();
  const set = (id: string, state: MascotState) => {
    if (mascotStates.indexOf(state) > mascotStates.indexOf(states.get(id) ?? "idle")) {
      states.set(id, state);
    }
  };
  const recentlyDone = (date: string | null) => {
    const completed = date ? Date.parse(date) : NaN;
    return completed < now + 60_000 && completed > now - DONE_WINDOW;
  };

  for (const duty of snapshot.duties) {
    if (duty.threadId) threadOwners.set(duty.threadId, duty.botId);
  }
  for (const item of snapshot.workItems) {
    if (item.threadId) threadOwners.set(item.threadId, item.botId);
    if (item.status === "waiting_user") set(item.botId, "waiting");
    if (item.status === "running" || item.status === "reviewing") set(item.botId, "working");
    if (item.status === "done" && recentlyDone(item.updatedAt)) set(item.botId, "done");
  }
  for (const decision of snapshot.decisions) {
    if (decision.status === "open") set(decision.botId, "waiting");
  }

  for (const thread of threads) {
    if (thread.archivedAt || thread.deletedAt) continue;
    const owner = owners.get(workThreadKey(thread)) ?? threadOwners.get(thread.id);
    if (!owner) continue;
    if (threadNeedsUser(thread)) {
      set(owner, "waiting");
    } else if (isWorking(thread)) {
      set(owner, "working");
    } else if (
      thread.latestRun?.status === "completed" &&
      recentlyDone(thread.latestRun.completedAt)
    ) {
      set(owner, "done");
    }
  }

  return states;
}
