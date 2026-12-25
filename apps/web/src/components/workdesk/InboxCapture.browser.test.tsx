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
  answerRpc, dispatchedCommands,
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

import { useTaskBoard } from "../../taskBoard";
it.each([import.meta.env.VITE_INBOX_SCENE??"failure"])("scene %s", async (scene) => {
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
  using _environment = installFakeEnvironment([running, chief, media, empty, ...(scene==="question"?[child]:[])], {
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
    Stream.make({ tasks: scene==="failure"?[{...failed,lastRunError:"工作目录不存在"}, {...weekly,lastRunStatus:"failed",lastRunError:"网络超时"}]:[] }),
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
      decisions: [],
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


  await vi.waitFor(()=>expect(q("[data-workdesk-chief]")).not.toBeNull());
  if(scene==="parked") useTaskBoard.setState({error:null,data:{tasks:[{title:"确认下周排期",folder:"/fixture",state:"user",snoozed:false,state_since:ago(15000),sessions:[],steps:[],missing:[]}],counts:{}} as never});
  await new Promise(r=>setTimeout(r,480));
  if(scene==="parked") q('[data-inbox-fold="later"]')?.click();
  if(scene==="question") await vi.waitFor(()=>expect(q("[data-workdesk-attention-count]")?.textContent).toBe("1"));
  if(scene==="failure") await vi.waitFor(()=>expect(q("[data-desk-failures]")?.textContent).toContain("有 2 件没做成"));
  if(scene==="empty")expect(q('[data-workdesk-attention="waiting"]')).toBeNull();
  if(scene==="parked")await vi.waitFor(()=>expect(q('[data-inbox-fold="later"]')?.getAttribute("aria-expanded")).toBe("true"));
  for(const theme of ["light","dark"] as const){
    applyThemePalette("stardust",theme);
    document.documentElement.classList.toggle("dark",theme==="dark");
    await new Promise(r=>setTimeout(r,320));
    await shot(scene+"-"+theme);
  }

  if(scene==="failure"){
    const btn=q("[data-desk-failures] button")!;
    btn.click();btn.click();
    await vi.waitFor(()=>expect(dispatchedCommands().filter(c=>c.type==="message.dispatch"&&c.threadId===chief.id)).toHaveLength(1));
  }
});
