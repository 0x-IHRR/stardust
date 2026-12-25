import { createMemoryHistory } from "@tanstack/react-router";
import {
  NodeId,
  PlanId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ScheduledTaskId,
  WS_METHODS,
  type OrchestrationV2Subagent,
  type WallArtifact,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Stream from "effect/Stream";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import { useOrgSnapshotOverride } from "~/state/organization";
import { applyThemePalette } from "~/themePalette";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { useWorkbenchMode } from "~/workbenchMode";
import {
  answerRpc,
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  threadWithQuestion,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { useOrcaBotStore } from "../orcaSidebar/orcaBotStore";
import { sampleOrgSnapshot } from "../organization/orgFixtures";
import { useWorkdeskStore } from "./workdeskStore";

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);
vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const P_STAR = ProjectId.make("proj-stardust");
const FIXTURE_TIME = Date.parse("2026-12-09T10:04:00Z");
const minutesAgo = (minutes: number) => new Date(FIXTURE_TIME - minutes * 60_000).toISOString();

function work(
  id: string,
  title: string,
  projectId: ProjectId,
  minutes: number,
  patch: Partial<FakeThread> = {},
): FakeThread {
  const base = threadWithHistory(id, 1);
  const at = minutesAgo(minutes);
  const stamp = DateTime.makeUnsafe(at);
  return {
    ...base,
    title,
    projectId,
    at,
    runs: base.runs.map((run) => ({
      ...run,
      requestedAt: stamp,
      startedAt: stamp,
      completedAt: stamp,
    })),
    ...patch,
  };
}

function scheduledTask(id: string, title: string, patch: Record<string, unknown>) {
  return {
    id,
    title,
    prompt: `${title}（示例）`,
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "18:00" },
    projectId: P_STAR,
    threadId: null,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    createdAt: minutesAgo(10_000),
    updatedAt: minutesAgo(600),
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
    ...patch,
  };
}

it("uses the release inspector, live assistant mascots, and the warm automation page", async () => {
  using _locale = testUiLocale("zh-CN");
  await page.viewport(1440, 960);
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.prepend(style);
  using _style = { [Symbol.dispose]: () => style.remove() };

  const now = FIXTURE_TIME;
  vi.setSystemTime(now);
  using _clock = { [Symbol.dispose]: () => vi.useRealTimers() };
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const base = work("style-c-eval", "模型盲选 · 十题复核", P_STAR, 8, { status: "running" });
  const root = { ...base.runs[0]!, status: "running" as const, completedAt: null };
  const chief = work("style-c-chief", "星尘总管家", P_STAR, 32);
  const question = threadWithQuestion("style-c-waiting", "请确认评分口径");
  const request = question.runtimeRequests![0]!;
  const child = work("style-c-waiting", "起草结论摘要", P_STAR, 2, {
    ...question,
    projectId: P_STAR,
    title: "起草结论摘要",
    pendingRuntimeRequest: { id: request.id, kind: request.kind, createdAt: request.createdAt },
  });
  const media = work("style-c-media", "自媒体主编", P_STAR, 3);
  const emptyBase = work("style-c-no-subtasks", "单独复核样本", P_STAR, 4, { status: "running" });
  const empty: FakeThread = {
    ...emptyBase,
    runs: emptyBase.runs.map((run) => ({ ...run, status: "running", completedAt: null })),
  };
  const taskRun = work("style-c-scheduled", "示例专栏 · 上次执行", P_STAR, 482, {
    scheduledTaskId: ScheduledTaskId.make("style-c-column"),
    status: "failed",
  });
  const subagent = (
    driver: string,
    provider: string,
    title: string,
    status: OrchestrationV2Subagent["status"],
    result: string | null,
  ): OrchestrationV2Subagent => ({
    id: NodeId.make(`style-c-agent-${driver}`),
    threadId: base.id,
    runId: root.id,
    parentNodeId: NodeId.make("style-c-root-node"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make(driver),
    providerInstanceId: ProviderInstanceId.make(provider),
    providerThreadId: null,
    childThreadId: status === "waiting" ? child.id : null,
    nativeTaskRef: null,
    prompt: title,
    title,
    model: null,
    status,
    result,
    startedAt: DateTime.makeUnsafe(ago(7)),
    completedAt: status === "completed" ? DateTime.makeUnsafe(ago(3)) : null,
    updatedAt: DateTime.makeUnsafe(ago(status === "completed" ? 3 : 1)),
  });
  const running: FakeThread = {
    ...base,
    items: base.items.map((item) =>
      item.type === "user_message"
        ? { ...item, text: "把十道盲选题的评分标准核对一遍，再整理成一份可以复查的结果。" }
        : item.type === "assistant_message"
          ? {
              ...item,
              text: "已经收齐初评结果。接下来复核边界题，并把出现分歧的判分依据补到评分表。",
            }
          : item,
    ),
    runs: [root],
    subagents: [
      subagent("codex", "codex", "整理题目与评分表", "completed", "已生成十道盲选题和评分表。"),
      subagent("grok", "grok", "查公开基准的做法", "running", null),
      subagent("claudeAgent", "claudeAgent", "起草结论摘要", "waiting", "请确认评分口径"),
    ],
    plans: [
      {
        id: PlanId.make("style-c-plan"),
        threadId: base.id,
        runId: root.id,
        nodeId: NodeId.make("style-c-root-node"),
        kind: "todo_list",
        status: "active",
        steps: [
          { id: "collect", text: "收齐三组样本与初评", status: "completed" },
          { id: "check", text: "核对 10 道盲选题", status: "running" },
          { id: "deliver", text: "归档评分表与复核结论", status: "pending" },
        ],
      },
    ],
  };
  using _environment = installFakeEnvironment([running, chief, child, media, empty, taskRun], {
    extraProjects: [{ id: P_STAR, title: "星尘实验室" }],
    providers: [
      { ...CODEX_PROVIDER, displayName: "Codex" },
      { ...CLAUDE_PROVIDER, displayName: "Claude 82 号" },
      { ...CODEX_PROVIDER, instanceId: "grok", driver: "grok", displayName: "Grok" },
    ],
    acceptCommands: true,
  });
  const artifacts: WallArtifact[] = [
    ["盲选题_10道", "md"],
    ["评分结果", "csv"],
    ["结论摘要", "md"],
    ["对比图", "png"],
    ["评分规则初稿", "md"],
  ].map(([name, extension], index) => ({
    id: `style-c-file-${index}`,
    threadId: running.id,
    path: `/workspace/eval/${name}.${extension}`,
    name: `${name}.${extension}`,
    extension: extension!,
    kind: extension === "png" ? "image" : "document",
    source: "file_change",
    createdAt: ago(index + 1),
    sizeBytes: 2400,
  }));
  const scopes = new Set<string | null>();
  const fallbackFetch = globalThis.fetch;
  using _files = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.pathname === "/api/artifact-wall/list") {
      scopes.add(url.searchParams.get("scope"));
      return Promise.resolve(
        Response.json({
          artifacts: url.searchParams.get("threadId") === running.id ? artifacts : [],
        }),
      );
    }
    return fallbackFetch(input, init);
  });
  const failed = scheduledTask("style-c-column", "示例专栏 · 每日 18:00", {
    threadId: taskRun.id,
    lastRunStatus: "failed",
    lastRunAt: "2026-12-09T02:02:00.000Z",
    lastRunError: "登录已过期，重新登录一次就好。",
    nextRunAt: "2026-12-10T02:00:00.000Z",
  });
  const weekly = scheduledTask("style-c-week", "每周复盘 · 周日 21:00", {
    lastRunStatus: "succeeded",
    schedule: { type: "fixed_time", timeOfDay: "21:00", weekdays: [0] },
    lastRunAt: "2026-12-07T05:03:00.000Z",
    nextRunAt: "2026-12-14T05:00:00.000Z",
  });
  const radar = scheduledTask("style-c-radar", "巡检与雷达 · 每小时", {
    schedule: { type: "interval", everyMs: 3_600_000 },
    lastRunStatus: "succeeded",
    lastRunAt: "2026-12-09T10:00:00.000Z",
    nextRunAt: "2026-12-09T11:00:00.000Z",
  });
  const disabled = scheduledTask("style-c-disabled", "每周归档 · 已暂停", {
    enabled: false,
    schedule: { type: "fixed_time", timeOfDay: "18:00", weekdays: [0] },
  });
  using _tasks = answerRpc(WS_METHODS.scheduledTasksSubscribe, () =>
    Stream.make({ tasks: [failed, weekly, radar, disabled] }),
  );
  const retry = vi.fn(() => ({
    task: { ...failed, lastRunStatus: "running", lastRunError: null },
  }));
  const toggle = vi.fn(() => ({ task: { ...weekly, enabled: false } }));
  using _retry = answerRpc(WS_METHODS.scheduledTasksRunNow, retry);
  using _toggle = answerRpc(WS_METHODS.scheduledTasksSetEnabled, toggle);

  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    language: "zh",
  });
  startI18n();
  await whenLocaleReady();
  const snapshot = sampleOrgSnapshot();
  useOrgSnapshotOverride.setState({
    snapshot: {
      ...snapshot,
      bots: snapshot.bots,
      workItems: [],
      decisions: snapshot.decisions.filter(
        (decision) => decision.botId === "bot-chief" && decision.status === "open",
      ),
      duties: [],
    },
  });
  useWorkbenchMode.getState().setMode("orca");
  useOrcaBotStore.getState().setActivePanel(null);
  useWorkdeskStore.setState({
    botThreads: {
      "bot-chief": { environmentId: ENVIRONMENT_ID, threadId: chief.id },
      "bot-release": { environmentId: ENVIRONMENT_ID, threadId: running.id },
      "bot-media": { environmentId: ENVIRONMENT_ID, threadId: media.id },
    },
    goalActive: false,
  });
  applyThemePalette("stardust", "light");
  using _reset = {
    [Symbol.dispose]: () => {
      useOrgSnapshotOverride.setState({ snapshot: null });
      useOrcaBotStore.getState().setActivePanel(null);
      useWorkbenchMode.getState().setMode("custom");
    },
  };
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${running.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const q = (selector: string) => document.querySelector<HTMLElement>(selector);
  const shot = async (name: string, element?: HTMLElement) => {
    const folder: string | undefined = import.meta.env.VITE_WORKDESK_STYLE_C_SHOTS;
    if (folder) {
      await page.screenshot({
        path: `${folder}/${name}.png`,
        animations: "disabled",
        ...(element ? { element } : {}),
      });
    }
  };

  const card = () => q("[data-thread-details-card]")!;
  const tabs = () => [...card().querySelectorAll<HTMLElement>("[data-inspector-tabs] button")];
  const tab = (name: RegExp) => tabs().find((entry) => name.test(entry.textContent ?? ""))!;
  await vi.waitFor(() => expect(q('[data-artifact-id="style-c-file-4"]')).not.toBeNull());
  await vi.waitFor(() =>
    expect(tabs().map((entry) => entry.textContent)).toEqual(["产物 5", "子任务", "项目"]),
  );
  const aside = q('[data-thread-details-panel="inline"]')!;
  const canvas = q("[data-chat-canvas]")!;
  expect(aside.getBoundingClientRect().top).toBeCloseTo(canvas.getBoundingClientRect().top, 0);
  expect(getComputedStyle(card().querySelector("[data-inspector-tabs]")!).marginInlineStart).toBe(
    "17px",
  );
  expect(scopes.has("project")).toBe(false);
  expect(q('[data-workdesk-tool="artifacts"]')).toBeNull();
  expect(
    q("[data-workdesk-artifact-deck], [data-workdesk-running-line], [data-workdesk-segments]"),
  ).toBeNull();
  await shot("right-panel-artifacts", card());

  await userEvent.click(tab(/子任务/));
  const runningTask = () => q('[data-thread-subtask="running"]');
  await vi.waitFor(() => expect(runningTask()?.textContent).toContain("查公开基准的做法"));
  expect(q('[data-thread-subtask="completed"]')?.textContent).toContain("整理题目与评分表");
  expect(q('[data-thread-subtask="waiting"]')?.textContent).toContain("等你");
  expect(card().querySelectorAll("[data-thread-details-attention]")).toHaveLength(1);
  expect(
    getComputedStyle(runningTask()!.querySelector("[data-thread-details-row-label]")!).fontSize,
  ).toBe("13px");
  const previousRect = runningTask()!.getBoundingClientRect();
  await userEvent.hover(runningTask()!);
  expect(getComputedStyle(runningTask()!).transform).toBe("none");
  expect(runningTask()!.getBoundingClientRect().height).toBe(previousRect.height);
  await shot("right-panel-states", card());

  const expectedStates = {
    "bot-chief": ["xingbao", "waiting"],
    "bot-release": ["fabanguan", "working"],
    "bot-media": ["zhubian", "done"],
    "bot-radar": ["xunjian", "idle"],
  };
  const assertMascots = async (attr: string) => {
    for (const [bot, [id, state]] of Object.entries(expectedStates)) {
      const mascot = q(`[${attr}="${bot}"] [data-assistant-mascot]`)!;
      expect(mascot.dataset.assistantMascot).toBe(id);
      expect(mascot.dataset.assistantMascotState).toBe(state);
      const active = mascot.querySelector<SVGSVGElement>("svg[data-assistant-mascot-visible]")!;
      expect(active.getBoundingClientRect().width).toBeGreaterThan(0);
      expect(active.dataset.shape).toBe(
        (
          { xingbao: "crown", fabanguan: "launch", zhubian: "page", xunjian: "radar" } as Record<
            string,
            string
          >
        )[id!],
      );
    }
  };
  for (const [bot, [id, state]] of Object.entries(expectedStates)) {
    const avatar = q(`[data-workdesk-assistant="${bot}"] .sidebar-assistant-avatar`)!;
    expect(avatar.dataset.assistantMascot).toBe(id);
    expect(avatar.dataset.assistantMascotState).toBe(state);
  }
  await shot("sidebar", q("[data-workdesk-sidebar]")!);
  await userEvent.click(q('[data-workdesk-tool="team"]')!);
  await vi.waitFor(() => expect(q("[data-workdesk-team-page]")).not.toBeNull());
  await assertMascots("data-workdesk-team-bot");
  expect(scopes.has("project")).toBe(false);
  for (const [bot, label] of [
    ["bot-release", "在做"],
    ["bot-media", "刚完成"],
    ["bot-radar", "空闲"],
  ]) {
    expect(q(`[data-workdesk-team-bot="${bot}"] [data-workdesk-team-bot-state]`)?.textContent).toBe(
      label,
    );
  }
  await shot("team-page");
  await userEvent.keyboard("{Escape}");

  await userEvent.click(q('[data-thread-subtask="waiting"] button')!);
  await vi.waitFor(() => expect(router.state.location.pathname).toContain(child.id));
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: empty.id },
  });
  await vi.waitFor(() => expect(tab(/产物/)).not.toBeNull());
  expect(tab(/子任务/)).toBeUndefined();
  expect(card().querySelector("[data-thread-subtask]")).toBeNull();
  await userEvent.click(q('[data-workdesk-tool="automations"]')!);
  await vi.waitFor(() => expect(q('[data-automation-state="failed"]')).not.toBeNull());
  const failedCard = q('[data-workdesk-automation-row="task:style-c-column"]')!;
  const healthyCard = q('[data-workdesk-automation-row="task:style-c-week"]')!;
  const disabledCard = q('[data-workdesk-automation-row="task:style-c-disabled"]')!;
  const failedHeading = failedCard.querySelector("button[aria-expanded]")!;
  expect(failedHeading.getAttribute("aria-expanded")).toBe("true");
  expect(failedCard.textContent).toContain("登录已过期");
  expect(healthyCard.dataset.automationState).toBe("ok");
  expect(disabledCard.dataset.automationState).toBe("disabled");
  expect(disabledCard.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("false");
  expect(q("[data-workdesk-automations] [data-desk-count]")?.textContent).toMatch(
    /已启用 3.*已暂停 1.*1 项需要处理/,
  );
  const automationPage = q('[data-workdesk-page="automations"]')!;
  const checkedSwitch = healthyCard.querySelector('[role="switch"]')!;
  expect(getComputedStyle(automationPage).backgroundColor).toBe("rgb(248, 248, 250)");
  expect(getComputedStyle(checkedSwitch).backgroundColor).toBe("rgb(112, 89, 219)");
  await shot("automation-failed", automationPage);
  await userEvent.click(failedHeading);
  expect(failedHeading.getAttribute("aria-expanded")).toBe("false");
  await shot("automation");
  await userEvent.click(failedHeading);
  await userEvent.click(page.getByRole("button", { name: "现在重试" }));
  await vi.waitFor(() => expect(retry).toHaveBeenCalledWith({ id: failed.id }));
  await userEvent.click(healthyCard.querySelector('[role="switch"]')!);
  await vi.waitFor(() => expect(toggle).toHaveBeenCalledWith({ id: weekly.id, enabled: false }));
  const result = failedCard.querySelector<HTMLButtonElement>("[data-desk-result]")!;
  expect(result.textContent).toBe("查看结果");
  await userEvent.click(result);
  await vi.waitFor(() => expect(router.state.location.pathname).toContain(taskRun.id));

  await userEvent.click(q('[data-workdesk-tool="automations"]')!);
  await userEvent.click(page.getByRole("button", { name: "交给总管家" }));
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toContain(chief.id);
    expect(page.getByTestId("composer-editor").element().textContent).toContain(
      "帮我起草一个定时任务",
    );
  });
  const avatar = q('[data-workdesk-bot-header="bot-chief"] svg[data-assistant-mascot-visible]')!;
  expect(
    avatar.closest("[data-assistant-mascot]")?.getAttribute("data-assistant-mascot-state"),
  ).toBe("waiting");
  expect(avatar.getAttribute("data-shape")).toBe("crown");
  const send = q("[data-workdesk-send]")!;
  expect(q("[data-chief-goal]")).toBeNull();
  expect(getComputedStyle(send).width).toBe("32px");
  expect(
    getComputedStyle(send)
      .transitionDuration.split(", ")
      .every((duration) => parseFloat(duration) <= 0.15),
  ).toBe(true);
  await commands.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  try {
    expect(getComputedStyle(send).transitionDuration).toBe("0s");
    expect(getComputedStyle(avatar).transitionDuration).toBe("0s");
  } finally {
    await commands.emulateMediaFeatures([]);
  }

  await userEvent.click(q('[data-workdesk-tool="automations"]')!);
  await userEvent.click(page.getByRole("button", { name: "新建", exact: true }));
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe("/settings/scheduled-tasks");
    expect(q('[role="dialog"]')?.textContent).toContain("新建");
  });
});
