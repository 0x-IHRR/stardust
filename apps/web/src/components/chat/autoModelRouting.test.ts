import type { ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  chooseRoute,
  heuristicIntent,
  modelTier,
  shouldAutoRouteNewConversation,
  ROUTING_INTENTS,
  type RouteCandidate,
} from "./autoModelRouting";

const intent = (id: string) => ROUTING_INTENTS.find((entry) => entry.id === id)!;
const NOW = Date.parse("2026-12-01T10:00:00Z");

function snapshot(usedPercent: number, resetsAt?: string): ServerProvider {
  return {
    usageLimits: { windows: [{ id: "five-hour", usedPercent, resetsAt }] },
  } as unknown as ServerProvider;
}

let order = 0;
function candidate(
  instance: string,
  model: string,
  tier: RouteCandidate["tier"],
  snap: ServerProvider = snapshot(10),
  driver = "claudeAgent",
): RouteCandidate {
  return {
    instanceId: instance as ProviderInstanceId,
    driver,
    instanceName: instance,
    model,
    modelName: model,
    tier,
    order: order++,
    snapshot: snap,
  };
}

describe("auto model routing", () => {
  it("only routes the first send of a fresh draft without a model pinned by the user or bot", () => {
    const fresh = { isServerThread: false, activeMessageCount: 0, explicitModelSelection: false };
    expect(shouldAutoRouteNewConversation(fresh)).toBe(true);
    expect(shouldAutoRouteNewConversation({ ...fresh, isServerThread: true })).toBe(false);
    expect(shouldAutoRouteNewConversation({ ...fresh, activeMessageCount: 1 })).toBe(false);
    expect(shouldAutoRouteNewConversation({ ...fresh, explicitModelSelection: true })).toBe(false);
  });

  it("decides obvious messages without a model call", () => {
    expect(heuristicIntent("帮我修一下登录页的报错")).toBe("code");
    expect(heuristicIntent("这个按钮的动效和配色再调一下")).toBe("design");
    expect(heuristicIntent("今天天气怎么样")).toBe("quick");
    // Two kinds of keyword, or a long mixed message, takes the classifier.
    expect(heuristicIntent("调研一下竞品然后把代码也重构掉")).toBeNull();
  });

  it("reads tiers from model names", () => {
    expect(modelTier({ slug: "claude-haiku-5-5", name: "Haiku 5.5" })).toBe("light");
    expect(modelTier({ slug: "claude-sonnet-5-5", name: "Sonnet 5.5" })).toBe("mid");
    expect(modelTier({ slug: "claude-opus-5-5", name: "Opus 5.5" })).toBe("strong");
  });

  it("sends code to the strong model and quick questions to the light one", () => {
    const candidates = [
      candidate("claude-1", "claude-opus-5-5", "strong"),
      candidate("claude-1", "claude-sonnet-5-5", "mid"),
      candidate("claude-1", "claude-haiku-5-5", "light"),
    ];
    const current = { instanceId: "claude-1" as ProviderInstanceId, model: "claude-sonnet-5-5" };
    expect(chooseRoute({ candidates, intent: intent("code"), current, now: NOW })?.model).toBe(
      "claude-opus-5-5",
    );
    expect(chooseRoute({ candidates, intent: intent("quick"), current, now: NOW })?.model).toBe(
      "claude-haiku-5-5",
    );
    const research = chooseRoute({ candidates, intent: intent("research"), current, now: NOW });
    expect(research?.model).toBe("claude-sonnet-5-5");
    expect(research?.changed).toBe(false);
  });

  it("keeps the thread's account, and moves off it only when its quota is gone", () => {
    const kept = [
      candidate("claude-1", "claude-opus-5-5", "strong", snapshot(40)),
      candidate("claude-2", "claude-opus-5-5", "strong", snapshot(5)),
    ];
    const current = { instanceId: "claude-1" as ProviderInstanceId, model: "claude-opus-5-5" };
    const stay = chooseRoute({ candidates: kept, intent: intent("code"), current, now: NOW });
    expect(stay?.instanceId).toBe("claude-1");
    expect(stay?.account).toBe("kept");

    const exhausted = [
      candidate("claude-1", "claude-opus-5-5", "strong", snapshot(100, "2026-12-01T12:00:00Z")),
      candidate("claude-2", "claude-opus-5-5", "strong", snapshot(30, "2026-12-03T00:00:00Z")),
      candidate("claude-3", "claude-opus-5-5", "strong", snapshot(60, "2026-12-01T15:00:00Z")),
    ];
    const moved = chooseRoute({ candidates: exhausted, intent: intent("code"), current, now: NOW });
    // Of the accounts with quota left, the one that renews soonest.
    expect(moved?.instanceId).toBe("claude-3");
    expect(moved?.account).toBe("quota");
  });

  it("falls back to the nearest tier and prefers Claude for design when it can", () => {
    const candidates = [
      candidate("codex", "gpt-5.5", "mid", snapshot(10), "codex"),
      candidate("claude-1", "claude-sonnet-5-5", "mid"),
    ];
    const design = chooseRoute({
      candidates,
      intent: intent("design"),
      current: null,
      now: NOW,
      preferDriver: "claudeAgent",
    });
    expect(design?.model).toBe("claude-sonnet-5-5");
    expect(design?.tier).toBe("mid");
  });
});
