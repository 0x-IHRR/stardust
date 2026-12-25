import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { brief, blocked, buildPage, ordinary, store, type Records } from "./AssistantCheckpoint.ts";

const idle = {
  thread: {
    id: "t",
    projectId: "p",
    deletedAt: null,
    archivedAt: null,
    lineage: { parentThreadId: null },
    activeProviderThreadId: "a",
    providerInstanceId: "codex",
  },
  providerThreads: [{ id: "a", driver: "codex", providerInstanceId: "codex" }],
  runs: [
    {
      id: "r",
      ordinal: 1,
      rootNodeId: "n",
      status: "completed",
      completedAt: 1,
      providerThreadId: "a",
      providerInstanceId: "codex",
      userMessageId: "u",
    },
  ],
  messages: [
    {
      id: "u",
      role: "user",
      createdBy: "user",
      creationSource: "web",
      context: { chiefConversation: true },
      text: "只用蓝色",
    },
  ],
  turnItems: [
    {
      id: "i",
      messageId: "answer",
      type: "assistant_message",
      nodeId: "n",
      runId: "r",
      status: "completed",
      text: "等待时间是多少？已核对。",
    },
  ],
  providerTurns: [],
  runtimeRequests: [],
  contextHandoffs: [],
  contextTransfers: [],
  subagents: [],
} as unknown as Records;

it.each([
  ["待答问题", { runtimeRequests: [{ type: "question", status: "pending" }] }],
  ["审批", { runtimeRequests: [{ type: "approval", status: "pending" }] }],
  ["队列", { runs: [{ status: "queued" }] }],
  ["等待", { runs: [{ status: "waiting" }] }],
  ["活动轮", { runs: [{ status: "running" }] }],
  ["子任务", { subagents: [{ status: "running" }] }],
  ["后台任务", { providerThreads: [{ pendingBackgroundTasks: [{}] }] }],
  ["后台命令", { turnItems: [{ type: "command", status: "running" }] }],
  ["交接", { contextHandoffs: [{ status: "ready", delivery: { status: "pending" } }] }],
  ["合并", { contextTransfers: [{ status: "pending" }] }],
  ["活动目标", { providerThreads: [{ goal: { status: "active" } }] }],
  [
    "待送回执",
    {
      subagents: [
        { origin: "app_owned", status: "completed", completionDelivery: { state: "pending" } },
      ],
    },
  ],
  [
    "已领回执",
    {
      subagents: [
        { origin: "app_owned", status: "completed", completionDelivery: { state: "claimed" } },
      ],
    },
  ],
  [
    "回执无消息",
    {
      runs: [
        {
          status: "completed",
          delegatedCompletion: { disposition: "open", delivery: { messageId: "missing" } },
        },
      ],
    },
  ],
] as const)("不切换 %s", (_, patch) =>
  assert.isTrue(blocked({ ...idle, ...patch } as unknown as Records)),
);

it("only accepts a direct user send", () => {
  const c = {
    createdBy: "user",
    creationSource: "web",
    context: { chiefConversation: true },
    text: "新事",
    dispatchMode: { type: "start_immediately" },
  };
  assert.isTrue(ordinary(c as never));
  for (const patch of [
    { context: {} },
    ...["继续", "刚才那个", "就按你说的"].map((text) => ({ text })),
    { text: " /goal" },
    { explicitQueue: true },
    { senderThreadId: "x" },
    { scheduledTaskId: "x" },
    { restartContinuationOfRunId: "x" },
    { notification: {} },
    { context: { chiefConversation: true, guest: true } },
  ])
    assert.isFalse(ordinary({ ...c, ...patch } as never));
});

it.effect(
  "preserves the previous page after failed writes and mismatched readback, survives reopening and rejects stale corrections",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const pages = store(fs, path, root);
      assert.isFalse(buildPage(idle)!.closed);
      const page = buildPage(idle, true)!;
      assert.isTrue(page.closed);
      assert.isTrue(yield* pages.save(page));
      const next = { ...page, ordinal: 2, goal: "更正为绿色" };
      const locked = store({ ...fs, rename: () => Effect.die("EPERM") }, path, root);
      assert.isFalse(yield* locked.save(next));
      assert.isTrue(yield* pages.matches(page));
      if (process.platform !== "win32") {
        assert.equal((yield* fs.stat(pages.location(page))).mode & 0o777, 0o600);
      }
      const full = store({ ...fs, writeFileString: () => Effect.die("ENOSPC") }, path, root);
      assert.isFalse(yield* full.save(next));
      assert.isTrue(yield* pages.matches(page));
      let reads = 0;
      const corrupt = store(
        {
          ...fs,
          readFileString: (file) =>
            file === pages.location(next) && ++reads === 2
              ? Effect.succeed("wrong reference")
              : fs.readFileString(file),
        },
        path,
        root,
      );
      assert.isFalse(yield* corrupt.save(next));
      assert.isTrue(yield* pages.matches(page));
      assert.isFalse(yield* pages.matches(next));
      assert.isTrue(yield* pages.save(next));
      const reopened = store(fs, path, root);
      assert.isTrue(yield* reopened.matches(next));
      assert.isFalse(yield* reopened.save(page));
      assert.isFalse(
        yield* reopened.matches({
          ...next,
          evidence: { ...page.evidence, itemId: "wrong" as never },
        }),
      );
      assert.isTrue(yield* reopened.matches(next));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it("uses delegated replies only as evidence and follows the restart chain", () => {
  const first = idle.runs[0]!;
  const wake = { ...first, id: "wake", ordinal: 2, userMessageId: "delivery" };
  const resume = {
    ...first,
    id: "resume",
    ordinal: 3,
    userMessageId: "restart",
    restartContinuationOfRunId: "wake",
  };
  const data = {
    ...idle,
    runs: [first, wake, resume],
    messages: [
      ...idle.messages,
      {
        id: "delivery",
        role: "user",
        createdBy: "agent",
        creationSource: "server",
        text: "必须改为黄色",
        delegatedCompletion: { parentRunId: first.id },
      },
      {
        id: "restart",
        role: "user",
        createdBy: "agent",
        creationSource: "server",
        text: "重启续跑",
      },
    ],
    turnItems: [
      ...idle.turnItems,
      { ...idle.turnItems[0], runId: "wake", text: "已回读" },
      { ...idle.turnItems[0], runId: "resume", text: "尚未发布？检查完毕。" },
    ],
  } as unknown as Records;
  const page = buildPage(data, true)!;
  assert.isTrue(page.closed);
  assert.equal(page.sources.length, 1);
  assert.deepEqual(page.decisionsAndCorrections, []);
  assert.notInclude(JSON.stringify(page.constraints), "黄色");
  assert.include(brief(page), "必须改为黄色");
  assert.include(brief(page), "系统证据");
  assert.isFalse(buildPage(data)!.closed);
  assert.isUndefined(
    buildPage(
      {
        ...data,
        messages: data.messages.map((m) =>
          m.id === "u" ? { ...m, scheduledTaskId: "timer" as never } : m,
        ),
      },
      true,
    ),
  );
});
