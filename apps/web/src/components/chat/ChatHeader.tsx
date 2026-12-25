import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { useOrcaBotStore } from "../orcaSidebar/orcaBotStore";
import { OrgThreadPill, useOrgThreadContext } from "../organization/OrgThread";
import { LiveAssistantAvatar } from "../workdesk/AssistantAvatar";
import { uiText } from "~/i18n";

import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { WorkdeskStateLine } from "../workdesk/WorkdeskStateLine";
import { useWorkbenchMode } from "../../workbenchMode";
import { WorkdeskBotHeader } from "../workdesk/WorkdeskBotHeader";
import { useBotOfThread } from "../workdesk/useWorkdesk";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon, ChevronLeftIcon } from "~/components/stardust-icons";
import {
  memo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { isTrailingDoubleClick } from "../Sidebar.logic";
import { Badge } from "../ui/badge";
import { MiddleTruncate } from "../ui/middle-truncate";
import { toastManager } from "../ui/toast";
import { useThreadActionMenu } from "~/hooks/useThreadActionMenu";
import { readLocalApi } from "~/localApi";
import { threadEnvironment } from "../../state/threads";
import { canShareWithGuestAtom } from "./guestShareAvailability";
import { useAtomValue } from "@effect/atom-react";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { ProjectFavicon } from "../ProjectFavicon";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { GuestShareIndicator } from "./GuestShareControls";
import { QuotaTopbar } from "../usage/QuotaTopbar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface ChatHeaderProps {
  activeThreadEnvironmentId: EnvironmentId;
  activeThreadId: ThreadId;
  activeThreadTitle: string;
  activeThreadLinkOrigin?: string | null | undefined;
  isServerThread: boolean;
  activeProject: EnvironmentProject | null;
  parentThreadLink: {
    title: string;
    environmentLabel?: string;
    open?: () => void;
    subtaskNavigation?: boolean;
  } | null;
  rightPanelOpen: boolean;
  onNewThreadInProject: () => void;
  onOpenProjectSettings?: (() => void) | undefined;
  onFindInThread?: ((threadRef: ScopedThreadRef) => void) | undefined;
  /** Set in the workbench: the header is one row of project / item, its state line and the quota capsule. */
  workdesk?: boolean | undefined;
  /** The model the conversation runs on, for a Bot's own conversation in the workbench. */
  workdeskModel?: string | null | undefined;
}

function resolveRenameCommit(input: {
  readonly title: string;
  readonly originalTitle: string;
}): { action: "commit"; title: string } | { action: "reject-empty" } | { action: "noop" } {
  const trimmed = input.title.trim();
  if (trimmed.length === 0) return { action: "reject-empty" };
  if (trimmed === input.originalTitle) return { action: "noop" };
  return { action: "commit", title: trimmed };
}

export const ChatHeader = memo(function ChatHeader({
  activeThreadEnvironmentId,
  activeThreadId,
  activeThreadTitle,
  activeThreadLinkOrigin,
  isServerThread,
  activeProject,
  parentThreadLink,
  rightPanelOpen,
  onNewThreadInProject,
  onOpenProjectSettings,
  onFindInThread,
  workdesk = false,
  workdeskModel = null,
}: ChatHeaderProps) {
  const gt = useGT();
  const orgThread = useOrgThreadContext(isServerThread ? activeThreadId : null);
  const setOrcaPanel = useOrcaBotStore((state) => state.setActivePanel);
  const workbench = useWorkbenchMode((state) => state.mode === "orca");
  // A Bot's own conversation shows the Bot (avatar, name, model, 设定) instead of the breadcrumb.
  const ownerBot = useBotOfThread(
    workdesk && isServerThread
      ? { environmentId: activeThreadEnvironmentId, threadId: activeThreadId }
      : null,
  );
  const localizedThreadTitle =
    activeThreadTitle === "New thread"
      ? uiText("New thread")
      : stardustDisplayText(activeThreadTitle);
  const activeProjectName = activeProject?.isScratch
    ? gt("No project")
    : stardustDisplayText(activeProject?.title ?? "");
  const activeProjectCwd = activeProject?.workspaceRoot ?? null;
  // Hovering the breadcrumb shows the whole path, even when the middle is folded or the end cut.
  const fullPath = [
    activeProject ? activeProjectName : null,
    parentThreadLink ? stardustDisplayText(parentThreadLink.title) : null,
    localizedThreadTitle,
  ]
    .filter(Boolean)
    .join(" / ");
  const activeThreadRef = scopeThreadRef(activeThreadEnvironmentId, activeThreadId);
  const canOperateThread = useEnvironmentScope(
    activeThreadEnvironmentId,
    AuthOrchestrationOperateScope,
  );
  const canShareWithGuest = useAtomValue(canShareWithGuestAtom(activeThreadEnvironmentId));
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [renaming, setRenaming] = useState<{
    threadId: ThreadId;
    environmentId: EnvironmentId;
    title: string;
  } | null>(null);
  if (
    renaming !== null &&
    (renaming.threadId !== activeThreadId ||
      renaming.environmentId !== activeThreadEnvironmentId ||
      !canOperateThread)
  ) {
    setRenaming(null);
  }
  const renamingTitle =
    canOperateThread &&
    renaming?.threadId === activeThreadId &&
    renaming.environmentId === activeThreadEnvironmentId
      ? renaming.title
      : null;
  const isRenamingTitle = renamingTitle !== null;
  const renameCommittedRef = useRef(false);
  const startRename = () => {
    if (
      !isServerThread ||
      !readEnvironmentScope(activeThreadEnvironmentId, AuthOrchestrationOperateScope)
    )
      return;
    renameCommittedRef.current = false;
    setRenaming({
      environmentId: activeThreadEnvironmentId,
      threadId: activeThreadId,
      title: stardustDisplayText(activeThreadTitle),
    });
  };
  const commitRename = (title: string) => {
    setRenaming(null);
    if (!readEnvironmentScope(activeThreadEnvironmentId, AuthOrchestrationOperateScope)) return;
    const resolution = resolveRenameCommit({
      title,
      originalTitle: renamingTitle ?? activeThreadTitle,
    });
    if (resolution.action === "reject-empty") {
      toastManager.add({ type: "warning", title: gt("Thread title cannot be empty") });
      return;
    }
    if (resolution.action === "noop") return;
    void updateThreadMetadata({
      environmentId: activeThreadEnvironmentId,
      input: { threadId: activeThreadId, title: resolution.title },
    }).then((result) => {
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt("Failed to rename thread"),
          description: error instanceof Error ? error.message : gt("An error occurred."),
        });
      }
    });
  };
  const { openMenu, closeMenu } = useThreadActionMenu({
    threadRef: isServerThread ? activeThreadRef : null,
    projectCwd: activeProjectCwd,
    onStartRename: startRename,
    onFind: onFindInThread,
    canShareWithGuest,
  });
  const openMenuFromTitle = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (isTrailingDoubleClick(event.detail)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    openMenu({ x: rect.left, y: rect.bottom + 4 }, contextMenuSourceOf(event));
  };
  // A native menu takes the second click, so only the in-page menu lets a double-click reach here.
  const handleTitleDoubleClick = (event: ReactMouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if ((event.target as HTMLElement).closest("[data-thread-title-chevron]") !== null) return;
    closeMenu();
    startRename();
  };
  const handleHeaderContextMenu = (event: ReactMouseEvent) => {
    if (renamingTitle !== null) return;
    if (!isServerThread && onOpenProjectSettings === undefined) return;
    event.preventDefault();
    if (!isServerThread) {
      const api = readLocalApi();
      if (!api) return;
      void api.contextMenu
        .show(
          [{ id: "project-settings", label: gt("Project settings"), icon: "settings" }],
          { x: event.clientX, y: event.clientY },
          contextMenuSourceOf(event),
        )
        .then((action) => {
          if (action === "project-settings") onOpenProjectSettings?.();
        });
      return;
    }
    openMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
  };
  const handleRenameKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      renameCommittedRef.current = true;
      commitRename(event.currentTarget.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      renameCommittedRef.current = true;
      setRenaming(null);
    }
  };
  return (
    <div
      data-liquid-chat-header=""
      data-right-panel-open={rightPanelOpen}
      className={cn(
        "@container/quota-header flex min-w-0 flex-1 items-center gap-2 sm:gap-3",
        workdesk
          ? "pr-[calc(var(--workdesk-card-width,320px)+var(--workdesk-pad,10px))]"
          : rightPanelOpen
            ? "pr-10"
            : "pr-24",
        !workdesk && "max-md:pr-36",
      )}
      onContextMenu={handleHeaderContextMenu}
    >
      {ownerBot && !parentThreadLink?.subtaskNavigation ? (
        <WorkdeskBotHeader bot={ownerBot} model={workdeskModel} />
      ) : (
        <WorkspaceBreadcrumb
          ariaLabel={gt("Thread breadcrumb")}
          className="flex-1 overflow-clip [overflow-clip-margin:2px]"
        >
          {parentThreadLink?.subtaskNavigation ? null : workbench &&
            orgThread.context &&
            !(workdesk && activeProject) ? (
            <>
              <WorkspaceBreadcrumbItem className="shrink">
                <button
                  type="button"
                  data-org-thread-crumb=""
                  onClick={() => setOrcaPanel({ kind: "bot", botId: orgThread.context!.bot.id })}
                  className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <LiveAssistantAvatar bot={orgThread.context.bot} size={20} />
                  <WorkspaceBreadcrumbText>{orgThread.context.bot.name}</WorkspaceBreadcrumbText>
                </button>
              </WorkspaceBreadcrumbItem>
              <WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbSeparator>
            </>
          ) : activeProject ? (
            <>
              <WorkspaceBreadcrumbItem className="shrink">
                <SharedTooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={gt("New thread in {project}", { project: activeProjectName })}
                      onClick={onNewThreadInProject}
                      className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    />
                  }
                  label={
                    <>
                      <T>
                        New thread in <Var>{activeProjectName}</Var>
                      </T>
                    </>
                  }
                >
                  <ProjectFavicon project={activeProject} className="size-3.5" />
                  <MiddleTruncate
                    data-slot="workspace-breadcrumb-text"
                    value={activeProjectName ?? ""}
                    showTitle={false}
                    variant="cap-aligned"
                  />
                </SharedTooltipTrigger>
              </WorkspaceBreadcrumbItem>
              <WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbSeparator>
            </>
          ) : null}
          {parentThreadLink ? (
            <>
              <WorkspaceBreadcrumbItem className="min-w-0 max-w-[60%] shrink">
                {parentThreadLink.open ? (
                  <SharedTooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={gt("Open parent thread: {title}", {
                          title: stardustDisplayText(parentThreadLink.title),
                        })}
                        onClick={parentThreadLink.open}
                        className="inline-flex min-w-0 max-w-full cursor-pointer items-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      />
                    }
                    label={fullPath}
                  >
                    {parentThreadLink.subtaskNavigation ? (
                      <ChevronLeftIcon className="size-3 shrink-0" aria-hidden />
                    ) : null}
                    <WorkspaceBreadcrumbText>
                      {parentThreadLink.subtaskNavigation
                        ? stardustDisplayText(parentThreadLink.title)
                        : `${gt("Subagent of", {
                            $context: "divider label; the parent thread title follows as a link",
                          })} ${stardustDisplayText(parentThreadLink.title)}`}
                    </WorkspaceBreadcrumbText>
                  </SharedTooltipTrigger>
                ) : (
                  <WorkspaceBreadcrumbText>
                    {gt("Subagent of", {
                      $context: "divider label; the parent thread title follows as a link",
                    })}{" "}
                    {stardustDisplayText(parentThreadLink.title)}
                    {parentThreadLink.environmentLabel
                      ? ` · ${parentThreadLink.environmentLabel}`
                      : null}
                  </WorkspaceBreadcrumbText>
                )}
              </WorkspaceBreadcrumbItem>
              <WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbSeparator>
            </>
          ) : null}
          <WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
            {renamingTitle !== null ? (
              <input
                autoFocus
                dir="auto"
                aria-label={gt("Thread title")}
                className="min-w-0 flex-1 rounded-sm bg-transparent text-sm font-medium text-foreground outline-none ring-1 ring-inset ring-ring/50 focus:ring-ring"
                defaultValue={renamingTitle}
                onBlur={(event) => {
                  if (renameCommittedRef.current) return;
                  if (
                    event.relatedTarget instanceof HTMLElement &&
                    event.relatedTarget.closest("button")
                  ) {
                    setRenaming(null);
                    return;
                  }
                  commitRename(event.currentTarget.value);
                }}
                onFocus={(event) => event.currentTarget.select()}
                onKeyDown={handleRenameKeyDown}
              />
            ) : isServerThread ? (
              <SharedTooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt("Thread actions for {title}", { title: localizedThreadTitle })}
                    aria-haspopup="menu"
                    onClick={openMenuFromTitle}
                    onDoubleClick={canOperateThread ? handleTitleDoubleClick : undefined}
                    className="group/thread-title inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-sm text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  />
                }
                label={fullPath}
              >
                <h2 className="min-w-0" dir={textDirection(activeThreadTitle)}>
                  <WorkspaceBreadcrumbText>{localizedThreadTitle}</WorkspaceBreadcrumbText>
                </h2>
                <ChevronDownIcon
                  aria-hidden
                  data-thread-title-chevron
                  className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/thread-title:opacity-100 group-focus-visible/thread-title:opacity-100"
                />
              </SharedTooltipTrigger>
            ) : (
              <SharedTooltipTrigger
                render={
                  <h2
                    aria-label={localizedThreadTitle}
                    className="min-w-0 flex-1"
                    dir={textDirection(activeThreadTitle)}
                  />
                }
                label={localizedThreadTitle}
              >
                <WorkspaceBreadcrumbText>{localizedThreadTitle}</WorkspaceBreadcrumbText>
              </SharedTooltipTrigger>
            )}
            {renamingTitle === null && workbench && orgThread.context ? (
              <OrgThreadPill context={orgThread.context} />
            ) : null}
            {renamingTitle === null && workdesk && isServerThread ? (
              <WorkdeskStateLine
                threadKey={scopedThreadKey(
                  scopeThreadRef(activeThreadEnvironmentId, activeThreadId),
                )}
              />
            ) : null}
            {renamingTitle === null && activeThreadLinkOrigin ? (
              <SharedTooltipTrigger
                render={<Badge variant="info" size="sm" />}
                label={
                  <>
                    <T>
                      Started by an agent on <Var>{activeThreadLinkOrigin}</Var> through a linked
                      environment.
                    </T>
                  </>
                }
              >
                <T>
                  From <Var>{activeThreadLinkOrigin}</Var>
                </T>
              </SharedTooltipTrigger>
            ) : null}
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      )}
      {isServerThread ? <GuestShareIndicator threadRef={activeThreadRef} /> : null}
      {/* The workbench shows the capsule over its right card (ChatView's quota slot). */}
      {workbench ? null : <QuotaTopbar />}
    </div>
  );
});
