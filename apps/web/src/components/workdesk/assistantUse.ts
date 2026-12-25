import type { OrgSnapshot } from "@t3tools/contracts";

/**
 * Whether this computer has used assistants, judged only from server data so a phone that never
 * opened one agrees with the desktop: any recorded assistant work, or a conversation titled with
 * an assistant's name (how an assistant's own conversation is created).
 */
export function hasUsedAssistants(
  snapshot: Pick<OrgSnapshot, "bots" | "workItems" | "duties" | "decisions" | "rounds">,
  threads: readonly { readonly environmentId: string; readonly title: string }[],
  primaryEnvironmentId: string | null,
): boolean {
  if (
    snapshot.workItems.length ||
    snapshot.duties.length ||
    snapshot.decisions.length ||
    snapshot.rounds.length
  )
    return true;
  const names = new Set(snapshot.bots.map((bot) => bot.name));
  return threads.some(
    (thread) => thread.environmentId === primaryEnvironmentId && names.has(thread.title.trim()),
  );
}
