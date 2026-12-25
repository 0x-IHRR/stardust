import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrgReportRoundInput,
  type OrgDispatchInput,
  type ModelSelection,
  type OrgWorkItem,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import * as DateTime from "effect/DateTime";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Layer from "effect/Layer";
import * as Scope from "../mcp/McpInvocationContext.ts";
import * as Orchestrator from "../mcp/OrchestratorMcpService.ts";
import * as Launch from "../orchestration-v2/ThreadLaunchService.ts";
import * as Threads from "../orchestration-v2/ThreadManagementService.ts";
import * as Projects from "../project/ProjectService.ts";
import * as Providers from "../provider/ProviderInstanceRegistry.ts";
import * as Tasks from "../scheduledTasks/ScheduledTaskService.ts";
import * as Settings from "../serverSettings.ts";
import * as Usage from "../usage/UsageService.ts";
import { makeDelivery } from "./OrganizationDelivery.ts";
import * as Closure from "./OrganizationClosure.ts";
import * as Org from "./OrganizationService.ts";
import * as Store from "./OrganizationStore.ts";
import { deliveryScope, deliverySession, mayContinue } from "./OrganizationRuntime.ts";
import { reportRound } from "./OrganizationRounds.ts";

const receiptModel = (...args: Parameters<typeof deliverySession>) =>
  deliverySession(...args).pipe(Effect.map((session) => session?.localReceiptModel));
const projectId = ProjectId.make("local");
const workerModel = { instanceId: ProviderInstanceId.make("codex"), model: "test-worker" };
const reviewerModel = { instanceId: ProviderInstanceId.make("review"), model: "test-reviewer" };
const job: OrgDispatchInput = {
  projectId,
  botId: "bot-release",
  kind: "task",
  text: "核对存档",
  acceptance: "有可复核的文件，等我确认",
  reviewerBotId: "bot-radar",
  modelSelection: workerModel,
  reviewerModel,
};
const submitted = {
  completed: ["完成存档"],
  evidence: "fixture/out.txt",
  started: [],
  decisions: [],
};
const passed = {
  completed: ["已核对"],
  evidence: "文件内容及哈希相符",
  verdict: "pass",
  started: [],
  decisions: [],
} as const;
const completedAt = "2026-12-10T07:30:00.000Z";

function fixture(
  workspaceRoot?: string,
  catalog: readonly (ModelSelection & { driver?: string })[] = [workerModel, reviewerModel],
  storeLayer = Store.layerMemory,
) {
  const launches: Launch.ThreadLaunchInput[] = [];
  const messages: Threads.ThreadManagementSendInput[] = [];
  const transcript: object[] = [];
  const stops: ThreadId[] = [];
  const unavailable = new Set<string>();
  const interrupted = new Set<string>();
  const recovered = new Map<string, string>();
  let active: { id: RunId; model: ModelSelection; restartContinuationOfRunId?: RunId } | undefined;
  const instances = catalog.map(({ instanceId, model, driver }) => ({
    instanceId,
    snapshot: {
      getSnapshot: Effect.sync(() => ({
        enabled: !unavailable.has(instanceId),
        status: "ready",
        instanceId,
        models: [{ slug: model, isLegacy: false }],
        driver: driver ?? "codex",
      })),
    },
  }));
  const services = Layer.mergeAll(
    storeLayer,
    Layer.mock(Providers.ProviderInstanceRegistry)({
      listInstances: Effect.succeed(instances as never),
    }),
    Layer.mock(Settings.ServerSettingsService)({
      getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
    }),
    Layer.mock(Projects.ProjectService)({
      getById: () => Effect.succeedSome({ workspaceRoot, defaultModelSelection: null } as never),
    }),
    Layer.mock(Tasks.ScheduledTaskService)({ subscribeList: () => Stream.empty }),
    Layer.mock(EventSink.EventSinkV2)({
      latestSequence: () => Effect.succeed(0),
      stream: () => Stream.empty,
    }),
    Layer.mock(Usage.UsageService)({}),
    Layer.mock(Orchestrator.OrchestratorMcpService)({}),
    Layer.mock(Launch.ThreadLaunchService)({
      launch: (input) =>
        Effect.sync(() => {
          launches.push(input);
          return { threadId: input.threadId!, resumed: false, projection: {} as never };
        }),
    }),
    Layer.mock(Threads.ThreadManagementService)({
      getThreadShell: () =>
        Effect.succeed({
          projectId,
          archivedAt: null,
          lineage: { relationshipToParent: null, parentThreadId: null },
        } as never),
      isProviderInstanceEnabledForProject: () => Effect.succeed(true),
      getThreadRecords: (threadId) =>
        Effect.succeed({
          thread: { title: "Test", projectId },
          messages: transcript.length
            ? transcript
            : active
              ? [{ id: "msg-" + active.id, createdBy: active.id === "manual" ? "user" : "system" }]
              : [],
          runs: recovered.has(threadId)
            ? [
                {
                  id: recovered.get(threadId),
                  ordinal: 1,
                  status: interrupted.has(threadId) ? "interrupted" : "completed",
                  completedAt: DateTime.makeUnsafe(completedAt),
                },
              ]
            : active
              ? [
                  {
                    id: active.id,
                    userMessageId: "msg-" + active.id,
                    restartContinuationOfRunId: active.restartContinuationOfRunId,
                    ordinal: 1,
                    status: "running",
                    providerInstanceId: active.model.instanceId,
                    modelSelection: active.model,
                  },
                ]
              : [],
        } as never),
      sendToThread: (input) =>
        Effect.sync(() => {
          messages.push(input);
          return { run: { id: RunId.make("redo-" + messages.length) } } as never;
        }),
      interruptThread: (input) =>
        Effect.sync(() => {
          stops.push(input.threadId);
          return { type: "no_active_run" } as const;
        }),
    }),
  );
  const layer = Layer.mergeAll(Org.layer, Closure.layer, Store.layerToolAccess).pipe(
    Layer.provideMerge(services),
    Layer.provide(NodeServices.layer),
  );
  const report = Effect.fn("syntheticRound")(function* (
    item: OrgWorkItem,
    id: string,
    input: OrgReportRoundInput,
    model: ModelSelection = item.workerModel!,
    restartOf?: string,
  ) {
    active = {
      id: RunId.make(id),
      model,
      ...(restartOf ? { restartContinuationOfRunId: RunId.make(restartOf) } : {}),
    };
    return yield* reportRound(input).pipe(
      Effect.provideService(Scope.McpInvocationContext, {
        environmentId: EnvironmentId.make("fixture"),
        capabilities: new Set(["orchestration"] as const),
        issuedAt: 0,
        requestNamespace: "fixture",
        thread: {
          threadId: ThreadId.make(item.threadId!),
          providerInstanceId: model.instanceId,
          providerSessionId: "fixture",
        },
        client: undefined,
        orgBotThread: true,
      }),
    );
  });
  const end = Effect.fn("endRound")(function* (item: OrgWorkItem, id: string, failure?: string) {
    const closure = yield* Closure.OrganizationClosure;
    yield* closure.complete({
      threadId: ThreadId.make(item.threadId!),
      runId: RunId.make(id),
      completedAt,
      ...(failure ? { failure } : {}),
    });
  });
  return {
    layer,
    transcript,
    launches,
    messages,
    stops,
    unavailable,
    report,
    end,
    recovered,
    interrupted,
  };
}

it.effect(
  "routes a submitted job to a separate reviewer once and accepts only after both runs complete",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const org = yield* Org.OrganizationService;
      const store = yield* Store.OrganizationStore;
      const { workItem: task } = yield* org.dispatch(job);
      expect(task).toMatchObject({
        status: "running",
        botId: job.botId,
        workerModel,
        reviewerModel,
      });
      expect(deliveryScope(task)).toBe("worker");
      expect(deliveryScope({ ...task, goal: "用本地草稿与官网对照，核实结果。" })).toBe("worker");
      expect(f.launches[0]?.initialMessage?.text).toContain(job.acceptance);
      expect(f.launches[0]?.modelSelection).toEqual(workerModel);
      expect(
        yield* Effect.flip(org.convertWorkItem({ workItemId: task.id, kind: "duty" })),
      ).toMatchObject({ reason: "invalid" });
      yield* f.report(task, "work", submitted);
      expect(f.launches).toHaveLength(1);
      const reply = {
        threadId: task.threadId,
        runId: "work",
        role: "assistant",
        streaming: false,
        text: "Final draft with three test cases",
      };
      f.transcript.push(
        reply,
        { ...reply, runId: "old", text: "STALE" },
        { ...reply, streaming: true, text: "UNFINISHED" },
        { ...reply, role: "user", text: "OTHER-INPUT" },
      );
      yield* f.end(task, "work");
      yield* f.end(task, "work");
      expect(f.launches).toHaveLength(2);
      expect(f.launches[1]).toMatchObject({
        runtimeMode: "approval-required",
        modelSelection: reviewerModel,
      });
      expect(f.launches[1]?.initialMessage?.text).toContain(submitted.evidence);
      expect(f.launches[1]?.initialMessage?.text).toContain(reply.text);
      expect(f.launches[1]?.initialMessage?.text).not.toMatch(/STALE|UNFINISHED|OTHER-INPUT/);
      f.transcript.length = 0;
      const before = yield* store.getSnapshot;
      const review = before.workItems[1]!;
      expect(deliveryScope(review)).toBe("review");
      expect(before.workItems[0]).toMatchObject({
        status: "reviewing",
        reviewThreadId: review.threadId,
        evidence: submitted.evidence,
      });
      expect(review).toMatchObject({
        parentItemId: task.id,
        botId: job.reviewerBotId,
        reviewForRunId: "work",
      });
      yield* f.report(review, "check", passed);
      expect((yield* store.read).decisions).toHaveLength(0);
      yield* f.end(review, "check");
      yield* f.end(review, "check");
      const ready = yield* store.getSnapshot;
      expect(ready.workItems[0]).toMatchObject({
        status: "waiting_user",
        reviewSummary: passed.completed[0],
        reviewEvidence: passed.evidence,
      });
      expect(ready.decisions).toHaveLength(1);
      expect(ready.decisions[0]?.options.map((o) => o.id)).toEqual(["accept", "return"]);
      const answer = { decisionId: ready.decisions[0]!.id, optionId: "accept", text: null };
      yield* org.answerDecision(answer);
      yield* org.answerDecision(answer);
      const after = yield* store.getSnapshot;
      expect(after.workItems[0]?.status).toBe("done");
      expect(after.decisions[0]?.status).toBe("answered");
      expect(f.messages).toHaveLength(0);
      expect(after.rounds).toHaveLength(2);
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect(
  "returns to the pinned worker and asks the user after two incomplete resubmissions",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const org = yield* Org.OrganizationService;
      const store = yield* Store.OrganizationStore;
      const { workItem: task } = yield* org.dispatch(job);
      yield* f.report(task, "work", submitted);
      yield* f.end(task, "work");
      const review = (yield* store.read).workItems[1]!;
      yield* f.report(review, "review", { ...passed, verdict: "return", completed: ["缺少附件"] });
      yield* f.end(review, "review");
      expect(f.messages[0]?.text).toContain("缺少附件");
      expect(f.messages[0]?.text).not.toContain(passed.evidence);
      expect((yield* store.read).workItems[0]?.reviewEvidence).toBe(passed.evidence);
      expect(f.messages[0]).toMatchObject({ modelSelection: workerModel, threadId: task.threadId });
      for (const id of ["redo-1", "redo-2"]) {
        yield* f.report(task, id, { ...submitted, evidence: "  " });
        yield* f.end(task, id);
        yield* f.end(task, id);
      }
      expect(f.messages).toHaveLength(2);
      const paused = yield* store.getSnapshot;
      expect(paused.workItems[0]).toMatchObject({ status: "waiting_user", revisionCount: 2 });
      const decision = paused.decisions[0]!;
      expect(decision.options.map((o) => o.id)).toEqual(["return"]);
      const answer = { decisionId: decision.id, text: "请补上附件", optionId: "return" };
      expect(
        yield* Effect.flip(org.answerDecision({ ...answer, optionId: "accept" })),
      ).toMatchObject({ reason: "invalid" });
      yield* org.answerDecision(answer);
      yield* org.answerDecision(answer);
      expect(f.messages).toHaveLength(3);
      expect(f.messages[2]?.text).toContain(answer.text);
      expect((yield* store.read).workItems[0]).toMatchObject({
        status: "running",
        revisionCount: 0,
      });
      yield* f.report(task, "redo-3", submitted);
      yield* f.end(task, "redo-3");
      const next = (yield* store.read).workItems[2]!;
      expect(next.threadId).not.toBe(review.threadId);
      yield* f.report(next, "review-2", passed);
      yield* f.end(next, "review-2");
      yield* org.answerDecision({ ...answer, decisionId: "org-accept:review-2" });
      expect(f.messages).toHaveLength(4);
      expect((yield* store.read).workItems[0]?.status).toBe("running");
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect(
  "blocks a failed or missing receipt, changed model or disabled review account without an alternate launch",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const org = yield* Org.OrganizationService;
      const store = yield* Store.OrganizationStore;
      expect(yield* Effect.flip(org.dispatch({ ...job, reviewerBotId: job.botId }))).toMatchObject({
        reason: "invalid",
      });
      const { workItem: failed } = yield* org.dispatch(job);
      yield* f.report(failed, "failed", submitted);
      yield* f.end(failed, "failed", "执行失败");
      expect((yield* store.read).workItems[0]).toMatchObject({
        status: "blocked",
        resultSummary: "执行失败",
      });
      const { workItem: missing } = yield* org.dispatch(job);
      expect(
        yield* Effect.flip(f.report(missing, "missing", submitted, reviewerModel)),
      ).toMatchObject({ code: "invalid_request" });
      yield* f.end(missing, "missing");
      yield* f.end(missing, "missing-retry");
      expect((yield* store.getSnapshot).rounds[0]).toMatchObject({
        missing: true,
        runId: "missing-retry",
      });
      expect((yield* store.read).workItems[1]?.status).toBe("blocked");
      const { workItem: disabled } = yield* org.dispatch(job);
      f.unavailable.add(reviewerModel.instanceId);
      yield* f.report(disabled, "disabled", submitted);
      yield* f.end(disabled, "disabled");
      expect((yield* store.read).workItems[2]?.status).toBe("blocked");
      expect(yield* Effect.flip(org.dispatch(job))).toMatchObject({ reason: "invalid" });
      expect(f.launches).toHaveLength(3);
      expect(f.messages).toHaveLength(1);
      expect(f.messages[0]?.threadId).toBe(missing.threadId);
      expect((yield* store.read).decisions).toHaveLength(0);
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect(
  "rejects a pass without evidence and cancels the active review without reviving the parent",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const org = yield* Org.OrganizationService;
      const store = yield* Store.OrganizationStore;
      const { workItem: task } = yield* org.dispatch(job);
      yield* f.report(task, "work", submitted);
      yield* f.end(task, "work");
      const first = (yield* store.read).workItems[1]!;
      yield* f.report(first, "review", { ...passed, evidence: "" });
      yield* f.end(first, "review");
      expect(f.messages).toHaveLength(1);
      expect((yield* store.read).decisions).toHaveLength(0);
      yield* f.report(task, "redo-1", submitted);
      yield* f.end(task, "redo-1");
      const active = (yield* store.read).workItems[2]!;
      yield* f.report(active, "review-2", passed);
      yield* org.cancelWorkItem({ workItemId: task.id });
      yield* f.end(active, "review-2");
      const results = yield* store.getSnapshot;
      expect(f.stops).toEqual([active.threadId]);
      expect(results.workItems[0]?.status).toBe("cancelled");
      expect(results.workItems[2]?.status).toBe("cancelled");
      expect(results.decisions).toHaveLength(0);
      expect(f.messages).toHaveLength(1);
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect(
  "restores an unprocessed receipt and waits for a fresh review, even across a new worker scope",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const org = yield* Org.OrganizationService;
      const store = yield* Store.OrganizationStore;
      const { workItem: task } = yield* org.dispatch(job);
      yield* f.report(task, "submitted-before-restart", submitted);
      f.recovered.set(task.threadId!, "submitted-before-restart");
      const recoverUntil = (status: string) =>
        store.changes.pipe(
          Stream.filter(
            (state) =>
              state.workItems[0]?.status === status && state.workItems[1]?.status !== "queued",
          ),
          Stream.runHead,
          Effect.provide(Closure.layerWorker),
        );
      yield* recoverUntil("reviewing");
      const review = (yield* store.read).workItems[1]!;
      expect(f.launches).toHaveLength(2);
      yield* f.report(review, "reviewed-before-restart", passed);
      f.recovered.set(review.threadId!, "reviewed-before-restart");
      yield* recoverUntil("waiting_user");
      yield* f.end(review, "reviewed-before-restart");
      expect(f.launches).toHaveLength(2);
      expect((yield* store.read).decisions).toHaveLength(1);
      yield* org.cancelWorkItem({ workItemId: task.id });
      const closed = yield* store.getSnapshot;
      expect(closed.decisions[0]?.status).toBe("dismissed");
      expect(closed.workItems[0]?.status).toBe("cancelled");
      expect(f.stops).toHaveLength(0);
      expect(
        yield* Effect.flip(
          org.answerDecision({
            decisionId: closed.decisions[0]!.id,
            optionId: "accept",
            text: null,
          }),
        ),
      ).toMatchObject({ reason: "invalid" });
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect(
  "resumes only on a new direct worker receipt and never accepts placeholder evidence or a missing verdict",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const org = yield* Org.OrganizationService;
      const store = yield* Store.OrganizationStore;
      const { workItem: task } = yield* org.dispatch(job);
      yield* f.end(task, "missing");
      yield* f.end(task, "missing-again");
      expect(yield* Effect.flip(f.report(task, "missing", submitted))).toMatchObject({
        code: "invalid_request",
      });
      expect(
        yield* Effect.flip(f.report(task, "ghost", submitted, workerModel, "missing")),
      ).toMatchObject({ code: "invalid_request" });
      expect((yield* store.read).workItems[0]?.status).toBe("blocked");
      expect(yield* Effect.flip(f.report(task, "unattended", submitted))).toMatchObject({
        code: "invalid_request",
      });
      yield* f.report(task, "manual", submitted);
      yield* f.end(task, "manual");
      const review = (yield* store.read).workItems[1]!;
      yield* f.report(review, "placeholder", { ...passed, evidence: "暂无证据" });
      yield* f.end(review, "placeholder");
      yield* f.report(task, "redo-1", submitted);
      yield* f.end(task, "redo-1");
      const next = (yield* store.read).workItems[2]!;
      yield* f.report(next, "no-verdict", submitted);
      yield* f.end(next, "no-verdict");
      expect((yield* store.read).decisions).toHaveLength(0);
      expect(f.messages).toHaveLength(3);
      expect((yield* store.read).workItems[0]?.status).toBe("running");
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect("an early clarification answer cannot promote the question to a submission", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const org = yield* Org.OrganizationService;
    const store = yield* Store.OrganizationStore;
    const { workItem: task } = yield* org.dispatch(job);
    const report = yield* f.report(task, "question", {
      ...submitted,
      decisions: [
        { kind: "decision", question: "选哪个文件？", background: "两个候选", options: [] },
      ],
    });
    expect((yield* store.read).workItems[0]?.status).toBe("waiting_user");
    yield* org.answerDecision({
      decisionId: report.decisionIds[0]!,
      optionId: null,
      text: "第一个",
    });
    yield* f.end(task, "question");
    expect(f.messages).toHaveLength(1);
    expect(f.messages[0]?.modelSelection).toEqual(workerModel);
    expect(f.launches).toHaveLength(1);
    expect((yield* store.read).workItems[0]?.status).toBe("running");
  }).pipe(Effect.provide(f.layer));
});

it.effect("keeps the first line as title when the user appends a requirement", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const org = yield* Org.OrganizationService;
    const { workItem: old } = yield* org.dispatch({
      ...job,
      text: "Research brief",
      dispatchKey: "orig",
    });
    const { workItem: amended } = yield* org.dispatch({
      ...job,
      text: old.goal + "\n\nLatest change\nc",
      dispatchKey: "amend",
      amend: { itemId: old.id, expectedThreadId: old.threadId! },
    });
    expect(amended.title).toBe(old.title);
  }).pipe(Effect.provide(f.layer));
});

it.effect("pins the amended task, ignores stale closure, and rejects conflicting copies", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const org = yield* Org.OrganizationService;
    const store = yield* Store.OrganizationStore;
    const request = {
      ...job,
      text: "write 614",
      originThreadId: "chief-chat",
      dispatchKey: "action-one",
    };
    const { workItem: old } = yield* org.dispatch(request);
    expect((yield* org.dispatch(request)).workItem.id).toBe(old.id);
    expect(f.launches).toHaveLength(1);
    yield* f.report(old, "early", submitted);
    const update = {
      ...request,
      text: "write 815",
      dispatchKey: "action-two",
      amend: { itemId: old.id, expectedThreadId: old.threadId! },
    };
    expect(
      yield* Effect.flip(org.dispatch({ ...update, projectId: ProjectId.make("wrong") })),
    ).toMatchObject({ reason: "invalid" });
    const { workItem: current } = yield* org.dispatch(update);
    expect(current.id).toBe(old.id);
    expect(current.title).toBe(old.title);
    expect(current.threadId).not.toBe(old.threadId);
    expect(current.priorVersions?.[0]?.goal).toBe("write 614");
    expect(f.stops).toContain(old.threadId);
    expect((yield* org.dispatch(update)).threadId).toBe(current.threadId);
    expect(yield* Effect.flip(org.dispatch({ ...update, dispatchKey: "third" }))).toMatchObject({
      reason: "invalid",
    });
    yield* f.end(old, "early");
    expect(f.launches).toHaveLength(2);
    yield* f.report(current, "fresh", submitted);
    yield* f.end(current, "fresh");
    const review = (yield* store.read).workItems.at(-1)!;
    expect(review.goal).toBe("write 815");
    expect(f.launches.at(-1)?.initialMessage?.text).toContain("815");
    yield* f.report(review, "fresh-review", passed);
    yield* f.end(review, "fresh-review");
    const decision = (yield* store.read).decisions[0]!;
    expect(decision.question).toContain(old.title);
    const next = yield* org.dispatch({
      ...job,
      text: "write 910",
      amend: { itemId: old.id, expectedThreadId: current.threadId! },
    });
    expect(next.workItem.evidence).toBeUndefined();
    expect(next.workItem.reviewThreadId).toBeUndefined();
    expect((yield* store.read).decisions[0]?.status).toBe("dismissed");
    expect(
      yield* Effect.flip(
        org.answerDecision({ decisionId: decision.id, optionId: "accept", text: null }),
      ),
    ).toMatchObject({ reason: "invalid" });
    expect((yield* store.read).workItems[0]?.status).toBe("running");
  }).pipe(Effect.provide(f.layer));
});

it.effect("a replaced review cannot complete the new version", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const org = yield* Org.OrganizationService;
    const store = yield* Store.OrganizationStore;
    const { workItem: worker } = yield* org.dispatch(job);
    yield* f.report(worker, "r1", submitted);
    yield* f.end(worker, "r1");
    const review = (yield* store.read).workItems.at(-1)!;
    yield* f.report(review, "late", passed);
    yield* org.dispatch({
      ...job,
      text: "v2",
      amend: { itemId: worker.id, expectedThreadId: worker.threadId! },
    });
    yield* f.end(review, "late");
    expect((yield* store.read).decisions).toHaveLength(0);
    expect((yield* store.read).workItems[1]?.status).toBe("cancelled");
    expect(f.stops).toContain(review.threadId);
  }).pipe(Effect.provide(f.layer));
});

it.effect(
  "pins local receipts to the authorized assignment and its current reviewer, including across replacement",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const org = yield* Org.OrganizationService;
      const store = yield* Store.OrganizationStore;
      const input = { ...job, dispatchKey: "key-a", allowLocalReceipt: true };
      const { workItem: worker } = yield* org.dispatch(input);
      const id = ThreadId.make(worker.threadId!);
      expect(yield* mayContinue(store, id)).toBe(false);
      expect(yield* mayContinue(store, ThreadId.make("ordinary"))).toBe(true);
      expect(yield* receiptModel(store, id, workerModel.instanceId)).toBe(workerModel.model);
      expect(yield* receiptModel(store, id, reviewerModel.instanceId)).toBeUndefined();
      expect(
        yield* Effect.flip(org.dispatch({ ...input, allowLocalReceipt: false })),
      ).toMatchObject({ reason: "invalid" });
      expect(
        yield* Effect.flip(
          f.report(worker, "run-a", {
            ...submitted,
            started: [{ title: "unexpected", goal: "unexpected" }],
          }),
        ),
      ).toMatchObject({ code: "invalid_request" });
      yield* f.report(worker, "run-a", submitted);
      yield* f.end(worker, "run-a");
      const reviewer = (yield* store.read).workItems[1]!;
      const reviewId = ThreadId.make(reviewer.threadId!);
      expect(yield* mayContinue(store, reviewId)).toBe(false);
      expect(yield* receiptModel(store, id, workerModel.instanceId)).toBeUndefined();
      expect(yield* receiptModel(store, reviewId, reviewerModel.instanceId)).toBe(
        reviewerModel.model,
      );
      const { workItem: replacement } = yield* org.dispatch({
        ...job,
        text: "改用新要求",
        dispatchKey: "key-b",
        amend: { itemId: worker.id, expectedThreadId: id },
      });
      expect(
        yield* receiptModel(store, ThreadId.make(replacement.threadId!), workerModel.instanceId),
      ).toBeUndefined();
      expect(yield* mayContinue(store, id)).toBe(false);
      expect(yield* receiptModel(store, reviewId, reviewerModel.instanceId)).toBeUndefined();
      expect(yield* Effect.flip(f.report(reviewer, "stale", passed))).toMatchObject({
        code: "invalid_request",
      });
      expect((yield* store.read).decisions).toHaveLength(0);
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect(
  "pins this assignment's role even when a reviewer by trade executes and rejects self verdicts",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const org = yield* Org.OrganizationService;
      const store = yield* Store.OrganizationStore;
      const { workItem } = yield* org.dispatch({
        ...job,
        botId: "bot-radar",
        reviewerBotId: "bot-chief",
      });
      for (const verdict of ["pass", "return"] as const) {
        expect(
          yield* Effect.flip(f.report(workItem, "work", { ...submitted, verdict })),
        ).toMatchObject({ code: "invalid_request" });
      }
      expect((yield* store.read).rounds).toHaveLength(0);
      yield* f.report(workItem, "work", submitted);
      yield* f.end(workItem, "work");
      const [worker, reviewer] = f.launches.map((l) => l.initialMessage!.text);
      expect(worker).toContain("本轮身份：执行人");
      expect(reviewer).toContain("本轮身份：独立复核人");
      for (const text of [worker, reviewer]) {
        expect(text).toContain("执行人：巡检与雷达");
        expect(text).toContain("复核人：星尘总管家");
      }
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect("limits local evidence work without granting automatic receipt permission", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const org = yield* Org.OrganizationService;
    const store = yield* Store.OrganizationStore;
    const { workItem: item } = yield* org.dispatch({
      ...job,
      text: "仅使用当前目录的材料，不联网。核实数据。",
    });
    const id = ThreadId.make(item.threadId!);
    expect(yield* deliverySession(store, id, workerModel.instanceId)).toEqual({
      deliveryScope: "local",
    });
    expect(
      yield* deliverySession(store, ThreadId.make("ordinary"), workerModel.instanceId),
    ).toBeUndefined();
    yield* f.report(item, "work", submitted);
    yield* f.end(item, "work");
    const review = (yield* store.read).workItems[1]!;
    expect(
      yield* deliverySession(store, ThreadId.make(review.threadId!), reviewerModel.instanceId),
    ).toEqual({ deliveryScope: "local" });
    expect(f.launches[1]?.initialMessage?.text).toContain("不得检索");
  }).pipe(Effect.provide(f.layer));
});

const readJob = {
  ...job,
  dispatchKey: "file-task",
  text: "做构建检查。仅使用当前目录，不联网。本轮执行人只运行 cat data.txt。独立复核人只运行 cat data.txt audit.txt。",
};

it.effect(
  "previews without reading, binds the route, and rereads only each role's inputs on return",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const f = fixture(root);
      yield* Effect.gen(function* () {
        const org = yield* Org.OrganizationService;
        const store = yield* Store.OrganizationStore;
        const assignment = yield* org.previewAssignment(readJob);
        expect(assignment.files).toMatchObject({
          worker: ["data.txt"],
          reviewer: ["data.txt", "audit.txt"],
        });
        expect((yield* store.read).workItems).toHaveLength(0);
        const request = { ...readJob, assignment };
        expect(yield* Effect.flip(org.dispatch(request))).toMatchObject({ reason: "invalid" });
        yield* fs.writeFileString(root + "/data.txt", "first-123");
        yield* fs.writeFileString(root + "/audit.txt", "review-only-789");
        for (const bad of [
          { ...request, assignment: { ...assignment, worker: reviewerModel } },
          {
            ...request,
            assignment: { ...assignment, files: { ...assignment.files!, worker: ["audit.txt"] } },
          },
          {
            ...request,
            assignment: { ...assignment, files: { ...assignment.files!, root: root + "/other" } },
          },
        ])
          expect(yield* Effect.flip(org.dispatch(bad))).toMatchObject({ reason: "invalid" });
        f.unavailable.add(reviewerModel.instanceId);
        expect(yield* Effect.flip(org.dispatch(request))).toMatchObject({ reason: "invalid" });
        f.unavailable.clear();
        expect(f.launches).toHaveLength(0);
        const { workItem: task } = yield* org.dispatch(request);
        expect((yield* org.dispatch(request)).workItem.id).toBe(task.id);
        expect(f.launches).toHaveLength(1);
        expect(yield* Effect.flip(org.dispatch(readJob))).toMatchObject({ reason: "invalid" });
        expect(f.launches[0]?.initialMessage?.text).toContain("first-123");
        expect(f.launches[0]?.initialMessage?.text).not.toContain("review-only-789");
        expect(task.goal).toBe(readJob.text);
        yield* fs.writeFileString(root + "/data.txt", "second-456");
        yield* f.report(task, "work", submitted);
        yield* f.end(task, "work");
        expect(f.launches[1]?.initialMessage?.text).toContain("second-456");
        expect(f.launches[1]?.initialMessage?.text).toContain("review-only-789");
        const review = (yield* store.read).workItems[1]!;
        yield* fs.writeFileString(root + "/data.txt", "third-321");
        yield* f.report(review, "review", { ...passed, verdict: "return", completed: ["请重算"] });
        yield* f.end(review, "review");
        expect(f.messages[0]?.text).toContain("third-321");
        expect(f.messages[0]?.text).not.toContain("review-only-789");
        yield* fs.remove(root + "/audit.txt");
        yield* f.report(task, "redo-1", submitted);
        yield* f.end(task, "redo-1");
        expect(f.launches).toHaveLength(2);
        expect((yield* store.read).workItems[0]?.status).toBe("blocked");
        const amend = {
          ...readJob,
          text: readJob.text + "\n重改",
          dispatchKey: "changed",
          amend: { itemId: task.id, expectedThreadId: task.threadId! },
        };
        const replacement = yield* org.previewAssignment(amend);
        expect(replacement.files).toBeUndefined();
        expect(yield* Effect.flip(org.dispatch({ ...amend, assignment }))).toMatchObject({
          reason: "invalid",
        });
        const next = yield* org.dispatch({ ...amend, assignment: replacement });
        expect(next.workItem.taskFiles).toBeUndefined();
        expect(f.launches[2]?.initialMessage?.text).not.toContain("third-321");
      }).pipe(Effect.provide(f.layer));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("keeps the file and receipt grants opt-in and independent", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const f = fixture(root);
    yield* Effect.gen(function* () {
      const org = yield* Org.OrganizationService;
      const { files, ...assignment } = yield* org.previewAssignment(readJob);
      expect(files).toBeDefined();
      const receipt = yield* org.dispatch({ ...readJob, assignment, allowLocalReceipt: true });
      expect(receipt.workItem.taskFiles).toBeUndefined();
      expect(receipt.workItem.allowLocalReceipt).toBe(true);
      expect(f.launches[0]?.runtimeMode).toBe("approval-required");
      expect(f.launches[0]?.initialMessage?.text).not.toContain("代读");
    }).pipe(Effect.provide(f.layer));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "carries the displayed cross-provider route into both launches and refuses changes after preview",
  () => {
    const sonnet = {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-5-5",
    };
    const grok = { instanceId: ProviderInstanceId.make("grok"), model: "grok-4" };
    const f = fixture(undefined, [
      workerModel,
      { ...sonnet, driver: "claudeAgent" },
      { ...grok, driver: "grok" },
    ]);
    return Effect.gen(function* () {
      const org = yield* Org.OrganizationService;
      const { reviewerModel: _pin, ...auto } = job;
      for (const [text, executor, reviewer] of [
        ["构建测试版", workerModel, sonnet],
        ["设计界面动效", sonnet, workerModel],
        ["调研竞品", grok, sonnet],
      ] as const) {
        const request = {
          ...auto,
          text,
          modelSelection: null,
          dispatchKey: "dispatch-" + executor.instanceId,
        };
        const assignment = yield* org.previewAssignment(request);
        expect(assignment).toMatchObject({ worker: executor, reviewer });
        const at = f.launches.length;
        f.unavailable.add(reviewer.instanceId);
        expect(yield* Effect.flip(org.dispatch({ ...request, assignment }))).toMatchObject({
          reason: "invalid",
        });
        expect(f.launches).toHaveLength(at);
        f.unavailable.clear();
        const { workItem } = yield* org.dispatch({ ...request, assignment });
        expect(f.launches[at]?.modelSelection).toEqual(executor);
        expect(f.launches[at]?.initialMessage?.text.includes("search_tool")).toBe(
          executor === grok,
        );
        yield* f.report(workItem, workItem.id, submitted);
        yield* f.end(workItem, workItem.id);
        expect(f.launches[at + 1]?.modelSelection).toEqual(reviewer);
        expect(f.launches[at + 1]?.initialMessage?.text).not.toContain("search_tool");
        expect(f.launches[at + 1]?.threadId).not.toBe(workItem.threadId);
      }
    }).pipe(Effect.provide(f.layer));
  },
);

function chainFixture() {
  const f = fixture();
  const start = Effect.gen(function* () {
    const org = yield* Org.OrganizationService;
    const store = yield* Store.OrganizationStore;
    const first = (yield* org.dispatch({ ...job, dispatchKey: "start" })).workItem;
    const next = {
      ...job,
      text: "下一步构建",
      dispatchKey: "then",
      dependsOn: { itemId: first.id, expectedThreadId: first.threadId! },
      assignment: yield* org.previewAssignment(job),
    };
    const second = (yield* org.dispatch(next)).workItem;
    expect(second.awaitingPredecessor).toBe(true);
    expect(f.launches).toHaveLength(1);
    return { org, store, first, next, second };
  });
  const review = Effect.fn("testChainReview")(function* (first: OrgWorkItem) {
    const store = yield* Store.OrganizationStore;
    yield* f.report(first, "prior-work", submitted);
    yield* f.end(first, "prior-work");
    const reviewer = (yield* store.read).workItems.find((w) => w.parentItemId === first.id)!;
    yield* f.report(reviewer, "verify-work", passed);
    yield* f.end(reviewer, "verify-work");
    expect(f.launches).toHaveLength(2);
    return { decisionId: (yield* store.read).decisions[0]!.id, optionId: "accept", text: null };
  });
  return { ...f, start, review };
}

it.effect("releases once only on human acceptance and shares only same-project summary", () => {
  const f = chainFixture();
  return Effect.gen(function* () {
    const { org, store, first, next, second } = yield* f.start;
    expect((yield* org.dispatch(next)).workItem.id).toBe(second.id);
    yield* Effect.flip(
      org.dispatch({ ...next, dependsOn: { ...next.dependsOn, expectedThreadId: "wrong" } }),
    );
    yield* Effect.flip(f.report(second, "early", submitted));
    yield* org.dispatch({ ...next, dispatchKey: "other", projectId: "external" });
    const answer = yield* f.review(first);
    yield* org.answerDecision(answer);
    yield* org.answerDecision(answer);
    expect(f.launches).toHaveLength(4);
    const same = f.launches[2]!;
    expect(same.threadId).toBe(second.threadId);
    expect(same.initialMessage!.text).toContain(submitted.completed[0]);
    expect(same.initialMessage!.text).not.toContain(passed.evidence);
    expect(same.initialMessage!.text).not.toContain(submitted.evidence);
    expect(f.launches[3]!.initialMessage!.text).not.toContain(submitted.completed[0]);
    expect((yield* store.read).workItems[1]?.status).toBe("running");
  }).pipe(Effect.provide(f.layer));
});

it.effect("never dispatches a pending task for a withdrawn or replaced prerequisite", () => {
  const f = chainFixture();
  return Effect.gen(function* () {
    const { org, store, first, next, second } = yield* f.start;
    yield* org.dispatch({ ...job, text: "新版", dispatchKey: "change", amend: next.dependsOn });
    expect((yield* store.read).workItems[1]?.status).toBe("blocked");
    yield* Effect.flip(org.dispatch({ ...next, dispatchKey: "stale" }));
    yield* org.cancelWorkItem({ workItemId: second.id });
    expect(f.stops).not.toContain(second.threadId);
    yield* org.cancelWorkItem({ workItemId: first.id });
    expect(f.launches).toHaveLength(2);
  }).pipe(Effect.provide(f.layer));
});

it.effect("rechecks pinned capacity when releasing an accepted dependency", () => {
  const f = chainFixture();
  return Effect.gen(function* () {
    const { org, store, first } = yield* f.start;
    const answer = yield* f.review(first);
    f.unavailable.add(workerModel.instanceId);
    yield* org.answerDecision(answer);
    expect((yield* store.read).workItems[1]?.status).toBe("blocked");
    expect(f.launches).toHaveLength(2);
  }).pipe(Effect.provide(f.layer));
});

it.effect("cancels a waiting task without ever touching the reserved thread", () => {
  const f = chainFixture();
  return Effect.gen(function* () {
    const { org, first, second } = yield* f.start;
    yield* org.cancelWorkItem({ workItemId: second.id });
    yield* org.answerDecision(yield* f.review(first));
    expect(f.stops).toHaveLength(0);
    expect(f.launches).toHaveLength(2);
  }).pipe(Effect.provide(f.layer));
});

it.effect(
  "recovers the exact crash window between committing acceptance and claiming the next step",
  () => {
    const f = chainFixture();
    return Effect.gen(function* () {
      const { org, store, first, next, second } = yield* f.start;
      const gate = yield* f.review(first);
      const delivery = yield* makeDelivery;
      const decision = (yield* store.read).decisions.find((x) => x.id === gate.decisionId)!;
      // Stop immediately after the durable write, before the command can release successors.
      yield* store.mutations.withPermit(delivery.answer(decision, gate));
      expect(f.launches).toHaveLength(2);
      yield* store.changes.pipe(
        Stream.filter((s) => s.workItems.find((x) => x.id === second.id)?.status === "running"),
        Stream.runHead,
        Effect.provide(Closure.layerWorker),
      );
      yield* org.answerDecision(gate);
      expect((yield* org.dispatch(next)).workItem.id).toBe(second.id);
      expect(f.launches).toHaveLength(3);
      expect(f.launches[2]?.threadId).toBe(second.threadId);
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect(
  "leaves later work waiting during a requested revision, including duplicate registration",
  () => {
    const f = chainFixture();
    return Effect.gen(function* () {
      const { org, store, first, next, second } = yield* f.start;
      const gate = yield* f.review(first);
      yield* org.answerDecision({ ...gate, optionId: "return", text: "再核对一次" });
      yield* Effect.all([org.dispatch(next), org.dispatch(next)], { concurrency: 2 });
      expect(f.launches).toHaveLength(2);
      expect(f.messages).toHaveLength(1);
      expect((yield* store.read).workItems.filter((w) => w.id === second.id)).toMatchObject([
        { status: "queued", awaitingPredecessor: true },
      ]);
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect(
  "reopens the SQLite ledger and resumes the original interrupted worker without redispatch",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* fs.makeTempFileScoped();
      const create = () => fixture(undefined, undefined, Store.layerFile(path));
      const first = create();
      const before = yield* Effect.gen(function* () {
        const org = yield* Org.OrganizationService;
        const store = yield* Store.OrganizationStore;
        const dispatch = Effect.fn(function* (text: string, prev?: OrgWorkItem) {
          return (yield* org.dispatch({
            ...job,
            text,
            ...(prev ? { amend: { itemId: prev.id, expectedThreadId: prev.threadId! } } : {}),
          })).workItem;
        });
        const submit = Effect.fn(function* (item: OrgWorkItem, id: string) {
          yield* first.report(item, id, submitted);
          yield* first.end(item, id);
          return (yield* store.read).workItems.at(-1)!;
        });
        const check = Effect.fn(function* (item: OrgWorkItem, id: string) {
          const review = yield* submit(item, id);
          yield* first.report(review, id + "-review", passed);
          yield* first.end(review, id + "-review");
          return (yield* store.read).decisions.at(-1)!;
        });
        const initial = yield* dispatch(job.text);
        yield* check(initial, "old");
        const edited = yield* dispatch("补一张图", initial);
        const final = yield* dispatch("c", edited);
        expect(final.title).toBe(initial.title);
        expect(final.priorVersions?.map((v) => v.goal)).toEqual([job.text, "补一张图"]);
        expect(final.priorVersions?.[0]).toMatchObject({
          resultSummary: "完成存档",
          reviewSummary: "已核对",
          evidence: submitted.evidence,
          reviewEvidence: passed.evidence,
        });
        expect(first.launches.at(-1)?.initialMessage?.text).toContain(job.text);
        const decision = yield* check(final, "final");
        yield* org.answerDecision({ decisionId: decision.id, optionId: "accept", text: null });
        yield* check(yield* dispatch("waiting"), "waiting");
        yield* submit(yield* dispatch("reviewing"), "reviewing");
        yield* first.end(yield* dispatch("blocked"), "blocked", "interrupted");
        const open = yield* dispatch("running");
        const snapshot = yield* store.read;
        expect(snapshot.workItems.find((w) => w.id === initial.id)).toMatchObject({
          status: "done",
          resultSummary: "完成存档",
          evidence: submitted.evidence,
          reviewEvidence: passed.evidence,
        });
        expect(
          snapshot.workItems
            .filter((w) => !w.parentItemId)
            .map((w) => w.status)
            .sort(),
        ).toEqual(["blocked", "done", "reviewing", "running", "waiting_user"]);
        const archived = Array.from({ length: 101 }, (_, i) => ({
          ...snapshot.rounds[0]!,
          id: "archived-" + i,
          runId: "archived-" + i,
          threadId: "other",
        }));
        yield* store.update((state) => [
          undefined,
          { ...state, rounds: [...archived, ...state.rounds] },
        ]);
        return { snapshot: yield* store.read, open };
      }).pipe(Effect.provide(first.layer), Effect.scoped);
      const second = create();
      yield* Effect.gen(function* () {
        const store = yield* Store.OrganizationStore;
        const org = yield* Org.OrganizationService;
        expect(yield* store.read).toEqual(before.snapshot);
        expect((yield* store.getSnapshot).rounds).toEqual(before.snapshot.rounds);
        const { open } = before;
        second.recovered.set(open.threadId!, "interrupted");
        second.interrupted.add(open.threadId!);
        // The other active review has no terminal event; keep its run alive.
        const reviewing = before.snapshot.workItems.find((w) => w.status === "reviewing")!;
        const review = before.snapshot.workItems.find(
          (w) => w.threadId === reviewing.reviewThreadId,
        )!;
        yield* second.report(review, "in-flight", passed);
        yield* store.changes.pipe(
          Stream.filter((state) =>
            state.workItems.some((w) => w.id === open.id && w.status === "blocked"),
          ),
          Stream.runHead,
          Effect.provide(Closure.layerWorker),
        );
        expect(second.launches).toHaveLength(0);
        expect((yield* store.read).rounds.some((r) => r.runId === "interrupted" && r.missing)).toBe(
          true,
        );
        second.recovered.delete(open.threadId!);
        yield* second.report(open, "manual", submitted);
        yield* second.end(open, "manual");
        const resumed = (yield* store.read).workItems.find((w) => w.id === open.id)!;
        expect(resumed).toMatchObject({
          status: "reviewing",
          threadId: open.threadId,
          goal: open.goal,
        });
        expect(second.launches.map((l) => l.threadId)).toEqual([resumed.reviewThreadId]);
        const pending = before.snapshot.decisions.find((d) => d.status === "open")!;
        yield* org.answerDecision({ decisionId: pending.id, optionId: "return", text: "补充说明" });
        expect(second.messages[0]?.threadId).toBe(pending.threadId);
        expect(second.launches).toHaveLength(1);
      }).pipe(Effect.provide(second.layer), Effect.scoped);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "retries a disconnected worker and a missing review once each, then delivers and releases dependencies",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const org = yield* Org.OrganizationService;
      const store = yield* Store.OrganizationStore;
      const ordinary = {
        ...job,
        text: "帮我看一下存档",
        acceptance: "按最新要求核对范围和交付证据，不发布、不付费。",
      };
      const { workItem: task } = yield* org.dispatch({ ...ordinary, dispatchKey: "first" });
      yield* org.dispatch({
        ...ordinary,
        text: "下一步构建",
        dispatchKey: "next",
        assignment: yield* org.previewAssignment(ordinary),
        dependsOn: { itemId: task.id, expectedThreadId: task.threadId! },
      });
      yield* f.end(task, "lost", "连接断开");
      yield* f.end(task, "lost", "连接断开");
      expect(f.messages).toHaveLength(1);
      expect(f.messages[0]?.threadId).toBe(task.threadId);
      yield* f.report(task, "restored", submitted);
      yield* f.end(task, "restored");
      const review = (yield* store.read).workItems.at(-1)!;
      yield* f.end(review, "missing-review");
      expect(f.messages[1]?.threadId).toBe(review.threadId);
      yield* f.report(review, "restored-review", passed);
      yield* f.end(review, "restored-review");
      const result = yield* store.getSnapshot;
      expect(result.workItems[0]).toMatchObject({
        status: "done",
        autoDelivered: true,
        retryCount: 1,
        revisionCount: 0,
        resultSummary: submitted.completed[0],
        evidence: submitted.evidence,
        reviewEvidence: passed.evidence,
      });
      expect(result.workItems[1]).toMatchObject({
        status: "running",
        acceptedSummary: submitted.completed[0],
      });
      expect(result.workItems[2]).toMatchObject({ status: "done", retryCount: 1 });
      expect(result.decisions).toHaveLength(0);
      expect(f.launches).toHaveLength(3);
    }).pipe(Effect.provide(f.layer));
  },
);
it.effect(
  "bounds retry without losing the submission and never retries refusal, cancellation or quota",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const org = yield* Org.OrganizationService;
      const store = yield* Store.OrganizationStore;
      for (const reason of ["用户取消", "超时，额度不足", "permission denied", "quota exceeded"]) {
        const { workItem: item } = yield* org.dispatch(job);
        yield* f.end(item, reason, reason);
        expect((yield* store.read).workItems.at(-1)?.status).toBe("blocked");
      }
      expect(f.messages).toHaveLength(0);
      const { workItem: item } = yield* org.dispatch(job);
      yield* f.report(item, "submission", submitted);
      yield* f.end(item, "submission");
      const review = (yield* store.read).workItems.at(-1)!;
      yield* f.end(review, "timeout", "timeout");
      yield* f.end(review, "timeout2", "timeout");
      expect(f.messages).toHaveLength(1);
      expect((yield* store.read).workItems.find((w) => w.id === item.id)).toMatchObject({
        status: "blocked",
        resultSummary: submitted.completed[0],
        evidence: submitted.evidence,
      });
    }).pipe(Effect.provide(f.layer));
  },
);
it.effect(
  "rejects automatic sensitive dispatch and retains the human gate after a confirmed route",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const org = yield* Org.OrganizationService;
      const store = yield* Store.OrganizationStore;
      const assignment = yield* org.previewAssignment(job);
      for (const text of ["发布", "付费", "删除", "改权限", "上传", "发送消息给他人", "部署上线"]) {
        expect(
          yield* Effect.flip(org.dispatch({ ...job, text, assignment, dispatchKey: "chat-auto" })),
        ).toMatchObject({ reason: "invalid" });
      }
      expect(
        yield* Effect.flip(
          org.dispatch({
            ...job,
            acceptance: "发布到网站",
            assignment,
            dispatchKey: "manual-without-confirmation",
          }),
        ),
      ).toMatchObject({ reason: "invalid" });
      expect(f.launches).toHaveLength(0);
      const { workItem: item } = yield* org.dispatch({
        ...job,
        text: "付费",
        acceptance: "检查结果",
        confirmedSensitive: true,
        assignment,
        dispatchKey: "manual",
      });
      yield* f.report(item, "submission", submitted);
      yield* f.end(item, "submission");
      const review = (yield* store.read).workItems.at(-1)!;
      yield* f.report(review, "checked", passed);
      yield* f.end(review, "checked");
      expect((yield* store.read).workItems[0]?.status).toBe("waiting_user");
      expect((yield* store.read).decisions[0]?.status).toBe("open");
    }).pipe(Effect.provide(f.layer));
  },
);
