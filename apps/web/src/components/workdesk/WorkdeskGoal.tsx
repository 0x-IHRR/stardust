import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { CheckIcon, ChevronDownIcon, SparkleIcon } from "~/components/stardust-icons";
import { useEffect, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { useProjects } from "../../state/entities";
import { useOrgCommands, useOrgSnapshot } from "../../state/organization";
import { useWorkbenchMode } from "../../workbenchMode";
import { botShortName, sortBots } from "../organization/orgLogic";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { toastManager } from "../ui/toast";
import { useOpenWorkThread } from "./useWorkdesk";
import { WORKDESK_ICON } from "./WorkdeskPanelChrome";
import { useWorkdeskStore } from "./workdeskStore";

export const GOAL_PLACEHOLDER = "说一个新目的，总管家会新建一件事去办，不会混进这段对话……";

/** Classes for the shared composer surface while it holds a new goal: a purple border. */
export const GOAL_SURFACE_CLASS =
  "shadow-[0_0_0_1.5px_var(--stardust-accent,#6d5ce8),0_8px_24px_color-mix(in_srgb,var(--stardust-accent,#6d5ce8)_14%,transparent)]";

/**
 * The new-goal draft on the shared composer. Entering it parks the thread's draft and shows the
 * goal draft; leaving (Esc, or after sending) puts the thread's draft back and keeps an unsent goal.
 * Sending creates a new work item through the org dispatch path instead of posting here.
 */
export function useGoalComposer(input: {
  readonly promptRef: React.RefObject<string>;
  readonly setPrompt: (text: string) => void;
  readonly focusComposer: () => void;
  readonly draftTargetKey: string;
  readonly environmentId: string;
  readonly projectId: string | null;
}): {
  readonly goalMode: boolean;
  readonly submitGoal: () => boolean;
  readonly leaveGoal: () => void;
} {
  const orca = useWorkbenchMode((state) => state.mode === "orca");
  const goalActive = useWorkdeskStore((state) => state.goalActive);
  // 今日简报 keeps the composer on a new goal for the chief, before and after each send.
  // 今日简报 is its own page now; only an explicit new-goal draft turns the composer.
  const goalMode = orca && goalActive;
  const parked = useRef<{ readonly key: string; readonly text: string } | null>(null);
  const { promptRef, setPrompt, focusComposer, draftTargetKey } = input;
  const commands = useOrgCommands();
  const { snapshot } = useOrgSnapshot();
  const projects = useProjects();
  const [sending, setSending] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- swaps the composer text between the thread's draft and the new-goal draft as the mode toggles
  useEffect(() => {
    if (!goalMode) return;
    parked.current = { key: draftTargetKey, text: promptRef.current };
    setPrompt(useWorkdeskStore.getState().goalDraft);
    focusComposer();
    return () => {
      const store = useWorkdeskStore.getState();
      // Sending clears the goal; leaving keeps what was typed for next time.
      if (store.goalActive || store.receipt === null) store.setGoalDraft(promptRef.current);
      setPrompt(parked.current?.text ?? "");
      parked.current = null;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- only the mode and the draft target decide when the texts swap
  }, [goalMode, draftTargetKey]);

  const submitGoal = () => {
    const text = promptRef.current.trim();
    if (!text || sending) return false;
    const { chief } = sortBots(snapshot.bots);
    if (!chief) {
      toastManager.add({ type: "error", title: "还没有总管家", description: "组织服务还没连上" });
      return false;
    }
    const store = useWorkdeskStore.getState();
    const target = resolveGoalProject(
      store.goalProjectKey,
      input.environmentId,
      input.projectId,
      projects,
    );
    if (!target) {
      toastManager.add({ type: "error", title: "先选一个项目" });
      return false;
    }
    setSending(true);
    void commands
      .dispatch({
        botId: chief.id,
        text,
        projectId: target.projectId,
        kind: null,
        modelSelection: null,
      })
      .then((result) => {
        setSending(false);
        if (!result.ok) {
          toastManager.add({
            type: "error",
            title: "没接上单，草稿还在",
            description: result.message,
          });
          return;
        }
        promptRef.current = "";
        setPrompt("");
        useWorkdeskStore.getState().setGoalDraft("");
        useWorkdeskStore.getState().showReceipt({
          result: result.value,
          projectTitle: target.title,
          environmentId: target.environmentId,
        });
      });
    return true;
  };

  return { goalMode, submitGoal, leaveGoal: () => useWorkdeskStore.getState().leaveGoal() };
}

function resolveGoalProject(
  chosenKey: string | null,
  environmentId: string,
  currentProjectId: string | null,
  projects: ReturnType<typeof useProjects>,
): { readonly projectId: string; readonly environmentId: string; readonly title: string } | null {
  const live = projects.filter((project) => project.archivedAt == null);
  const byKey = (key: string | null) =>
    key
      ? live.find(
          (project) => scopedProjectKey(scopeProjectRef(project.environmentId, project.id)) === key,
        )
      : undefined;
  const project =
    byKey(chosenKey) ??
    live.find(
      (candidate) => candidate.id === currentProjectId && candidate.environmentId === environmentId,
    ) ??
    live[0];
  return project
    ? { projectId: project.id, environmentId: project.environmentId, title: project.title }
    : null;
}

/** 「新目的 → ✦ 总管家 · 项目 ▾」 above the composer text. */
export function GoalTargetLine({
  environmentId,
  projectId,
}: {
  readonly environmentId: string;
  readonly projectId: string | null;
}) {
  const projects = useProjects().filter(
    (project) => project.archivedAt == null && !project.isScratch,
  );
  const { snapshot } = useOrgSnapshot();
  const { chief } = sortBots(snapshot.bots);
  const chosenKey = useWorkdeskStore((state) => state.goalProjectKey);
  const setChosenKey = useWorkdeskStore((state) => state.setGoalProjectKey);
  const [open, setOpen] = useState(false);
  const target = resolveGoalProject(chosenKey, environmentId, projectId, projects);
  return (
    <div data-workdesk-goal-line="" className="mb-1.5 flex items-center gap-2 text-[13.5px]">
      <span className="text-muted-foreground">新目的 →</span>
      <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[color-mix(in_srgb,var(--stardust-accent,#6d5ce8)_10%,transparent)] px-2.5 font-semibold text-[var(--stardust-accent,#6d5ce8)]">
        <SparkleIcon {...WORKDESK_ICON} className="size-4 fill-current" />
        {chief ? botShortName(chief) : "总管家"}
      </span>
      <span className="text-muted-foreground">·</span>
      <span className="text-muted-foreground">项目</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              data-workdesk-goal-project=""
              className="inline-flex h-7 max-w-[14rem] cursor-pointer items-center gap-1 rounded-full bg-muted px-2.5 font-semibold text-foreground hover:bg-accent"
            >
              <span className="truncate">{target?.title ?? "选项目"}</span>
              <ChevronDownIcon {...WORKDESK_ICON} className="size-4" />
            </button>
          }
        />
        <PopoverPopup side="top" align="start" width="sm" padding="compact">
          <div
            role="menu"
            aria-label="放到哪个项目"
            className="flex max-h-72 flex-col overflow-y-auto"
          >
            {projects.map((project) => {
              const key = scopedProjectKey(scopeProjectRef(project.environmentId, project.id));
              const selected =
                target?.projectId === project.id && target.environmentId === project.environmentId;
              return (
                <button
                  key={key}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  onClick={() => {
                    setChosenKey(key);
                    setOpen(false);
                  }}
                  className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-[13.5px] text-foreground hover:bg-accent"
                >
                  <CheckIcon
                    {...WORKDESK_ICON}
                    className={cn("size-4", selected ? "visible" : "invisible")}
                  />
                  <span className="min-w-0 flex-1 truncate">{project.title}</span>
                </button>
              );
            })}
          </div>
        </PopoverPopup>
      </Popover>
      <span className="flex-1" />
      <span className="text-[12.5px] text-muted-foreground">Esc 回到原来那件事</span>
    </div>
  );
}

/** 「✓ 已接单 · 新建了一件事「…」，在 自媒体 下」 with 打开 › and 撤回, until dismissed. */
export function GoalReceiptCard() {
  const receipt = useWorkdeskStore((state) => state.receipt);
  const dismiss = useWorkdeskStore((state) => state.dismissReceipt);
  const commands = useOrgCommands();
  const openThread = useOpenWorkThread();
  const [withdrawn, setWithdrawn] = useState(false);
  const [lastReceipt, setLastReceipt] = useState(receipt);
  if (receipt !== lastReceipt) {
    setLastReceipt(receipt);
    setWithdrawn(false);
  }
  if (!receipt) return null;
  const { result } = receipt;
  const duty = result.interpretedKind === "duty";
  return (
    <div
      data-workdesk-goal-receipt=""
      role="status"
      className={cn(
        "mb-2 rounded-2xl px-4 py-3 text-[14px] leading-[22px]",
        withdrawn
          ? "bg-muted text-muted-foreground"
          : "bg-[color-mix(in_srgb,var(--success)_8%,var(--card))] text-foreground shadow-[0_0_0_1px_color-mix(in_srgb,var(--success)_28%,transparent)]",
      )}
    >
      <div>
        <b className={cn("font-semibold", withdrawn ? "" : "text-success")}>
          {withdrawn ? "已撤回" : "✓ 已接单"}
        </b>
        {" · "}新建了一件事「{result.workItem.title}」，在{" "}
        <b className="font-semibold">{receipt.projectTitle}</b> 下
      </div>
      {withdrawn ? null : (
        <div className="text-[13px] text-muted-foreground">
          {duty ? "当成长期职责，按时醒来；" : "做完交「本轮状态」；"}
          {result.workItem.workerLabel ?? `由 ${result.modelLabel} 来做`}
          ，要你拍板时会出现在顶部「需要你」
        </div>
      )}
      <div className="mt-1 flex items-center gap-4 text-[13.5px] font-semibold">
        {withdrawn ? null : (
          <>
            <button
              type="button"
              data-workdesk-receipt-open=""
              onClick={() => {
                dismiss();
                openThread(result.threadId, receipt.environmentId);
              }}
              className="cursor-pointer text-[var(--stardust-accent,#6d5ce8)] hover:underline"
            >
              打开 ›
            </button>
            <button
              type="button"
              data-workdesk-receipt-withdraw=""
              onClick={() =>
                void (
                  duty && result.duty
                    ? commands.revokeDuty(result.duty.id)
                    : commands.cancelWorkItem(result.workItem.id)
                ).then((outcome) => {
                  if (outcome.ok) setWithdrawn(true);
                  else
                    toastManager.add({
                      type: "error",
                      title: "没撤回成功",
                      description: outcome.message,
                    });
                })
              }
              className="cursor-pointer text-muted-foreground hover:text-foreground"
            >
              撤回
            </button>
          </>
        )}
        <span className="flex-1" />
        <button
          type="button"
          onClick={dismiss}
          className="cursor-pointer text-[12.5px] font-normal text-muted-foreground hover:text-foreground"
        >
          知道了
        </button>
      </div>
    </div>
  );
}
