import { type EnvironmentId, type ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { ComposerHandleContext } from "../../composerHandleContext";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  useAnyEnvironmentHiding,
  useHiddenThreadKeys,
  useQuietThreadShell,
} from "../../state/entities";
import { useEnvironmentShellStatus } from "../../state/shell";
import { useEnvironmentThread } from "../../state/threads";
import { linkedThreadRouteParams, linkedThreadSurface } from "../../linkedThreadSurface";
import {
  buildThreadRouteParams,
  isThreadRouteSnapshotAuthoritative,
  resolveThreadRouteRenderState,
} from "../../threadRoutes";
import { useOpenThreadFamily } from "../ThreadRouteView";
import ChatView from "../ChatView";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { LinkedThread } from "../chat/LinkedThreadPane";
import { useWorkflowThreadOpen } from "./useWorkflowThreadOpen";

/** Opens the thread as a full thread view; `linked` reads it through `viaEnvironmentId`. */
export function useOpenThreadPage(): (
  threadRef: ScopedThreadRef,
  viaEnvironmentId?: EnvironmentId,
) => void {
  const navigate = useNavigate();
  return (threadRef, viaEnvironmentId) =>
    void (viaEnvironmentId === undefined
      ? navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) })
      : navigate({
          to: "/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId",
          params: linkedThreadRouteParams({ viaEnvironmentId, ...threadRef }),
        }));
}

/** What a transcript's tab is called: the step its agent did, or the thread's own title. */
export function WorkflowThreadTabLabel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const shell = useQuietThreadShell(threadRef);
  const step = shell?.workflowRun?.step;
  return step === undefined
    ? (shell?.title ?? gt("Agent", { $context: "fallback title of a coding agent's thread" }))
    : gt("{step} · transcript", { step, $context: "tab: the agent thread of a workflow step" });
}

/**
 * An agent step's thread beside its run: the same chat as anywhere, composer included, so a
 * person can read what the agent did and talk to it without leaving the run.
 */
export default function WorkflowThreadPane({
  viaEnvironmentId,
  threadRef,
}: {
  /** The environment running the workflow. */
  readonly viaEnvironmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
}) {
  const threadOpen = useWorkflowThreadOpen(viaEnvironmentId, threadRef.environmentId);
  if (threadOpen.open === "linked" && threadOpen.label !== null) {
    const surface = linkedThreadSurface({
      viaEnvironmentId,
      ...threadRef,
      label: threadOpen.label,
      title: null,
    });
    return <LinkedThread key={surface.id} panelRef={null} surface={surface} visible />;
  }
  return <ConnectedThreadPane threadRef={threadRef} />;
}

export function ConnectedThreadPane({
  threadRef,
  deskTask = false,
  taskComposer,
  autoFocusComposer = false,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly deskTask?: boolean;
  readonly taskComposer?: SideChatParentPanel["taskComposer"];
  readonly autoFocusComposer?: boolean;
}) {
  const gt = useGT();
  const openThreadPage = useOpenThreadPage();
  const shell = useQuietThreadShell(threadRef);
  const hiding = useAnyEnvironmentHiding();
  const hidden = useHiddenThreadKeys().has(threadKey(threadRef));
  const snapshotLoaded = isThreadRouteSnapshotAuthoritative(
    useEnvironmentShellStatus(threadRef.environmentId),
  );
  // A newly assigned task may arrive before its shell row. Let the execution
  // thread itself resolve existence, as the full conversation does.
  const detail = useEnvironmentThread(
    shell === null ? threadRef.environmentId : null,
    shell === null ? threadRef.threadId : null,
  );
  const state = resolveThreadRouteRenderState({
    bootstrapComplete: snapshotLoaded,
    serverThreadExists: shell !== null,
    serverThreadDeleted: shell?.deletedAt != null,
    unlistedThreadDetail: detail,
    draftThreadExists: false,
  });
  useOpenThreadFamily(threadRef, snapshotLoaded && shell === null);
  const openFull = () => openThreadPage(threadRef);
  // The diff panel and the terminal drawer belong to the full thread view, so both lead there.
  const panel: SideChatParentPanel = {
    deskTask,
    taskComposer,
    hostRef: threadRef,
    openToolDiff: openFull,
    runShellCommand: openFull,
  };
  return hidden || state !== "ready" || (hiding && shell === null) ? (
    <p className="p-3 text-xs text-muted-foreground" role="status">
      {hidden || state === "missing"
        ? gt("This thread is no longer there.")
        : gt("Loading the thread…")}
    </p>
  ) : (
    // The attribute is how the embedded chat knows the keyboard is meant for it.
    <div data-side-chat-pane className="flex min-h-0 flex-1 flex-col">
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <ChatView
            environmentId={threadRef.environmentId}
            threadId={threadRef.threadId}
            routeKind="server"
            embedded={panel}
            autoFocusComposer={autoFocusComposer}
          />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </div>
  );
}
