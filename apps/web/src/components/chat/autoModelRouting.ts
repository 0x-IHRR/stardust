import type { ProviderInstanceId, ServerProvider, ServerProviderModel } from "@t3tools/contracts";
import { exhaustedUsageWindow, remainingPercent } from "@t3tools/shared/usageLimits";
import type { ProviderInstanceEntry } from "../../providerInstances";

export function shouldAutoRouteNewConversation(input: {
  readonly isServerThread: boolean;
  readonly activeMessageCount: number;
  readonly explicitModelSelection: boolean;
}): boolean {
  return !input.isServerThread && input.activeMessageCount === 0 && !input.explicitModelSelection;
}

export type RoutingTier = "light" | "mid" | "strong";
export type RoutingIntentId = "quick" | "code" | "design" | "research" | "automation";

export interface RoutingIntent {
  readonly id: RoutingIntentId;
  /** What the classifier reads; short English phrases suit small models best. */
  readonly classifierLabel: string;
  /** Shown in the routing note. */
  readonly label: string;
  readonly tier: RoutingTier;
}

export const ROUTING_INTENTS: readonly RoutingIntent[] = [
  {
    id: "quick",
    classifierLabel: "a quick question, explanation, translation or small talk",
    label: "快速问答",
    tier: "light",
  },
  {
    id: "code",
    classifierLabel: "writing, fixing, refactoring, reviewing or testing code",
    label: "写代码 / 修 bug",
    tier: "strong",
  },
  {
    id: "design",
    classifierLabel: "visual or UI design, animation, layout, styling or aesthetics",
    label: "界面与视觉设计",
    tier: "strong",
  },
  {
    id: "research",
    classifierLabel: "research, analysis, comparison, planning or long-form writing",
    label: "调研与写作",
    tier: "mid",
  },
  {
    id: "automation",
    classifierLabel: "scheduled, batch or repetitive automation work",
    label: "定时与批量任务",
    tier: "mid",
  },
];

const KEYWORDS: Record<RoutingIntentId, RegExp> = {
  code: /(代码|报错|bug|修复|重构|单元测试|测试用例|编译|类型检查|typecheck|stack ?trace|exception|refactor|\bfix\b|\bdebug\b|\.tsx?\b|\.py\b|```)/i,
  design: /(界面|视觉|动画|动效|配色|排版|原型|审美|图标|ui\b|ux\b|figma|css|样式|好看|设计稿)/i,
  research: /(调研|分析|对比|报告|方案|总结一下|写一篇|文章|论文|research|analy[sz]e|compare)/i,
  automation: /(定时|每天|每周|巡检|批量|汇总|雷达|自动化任务|cron|schedule|batch)/i,
  quick: /^$/,
};

/**
 * Obvious cases decided without a model call: exactly one kind of keyword, or a short plain question.
 * Returns null when it takes a reader to tell.
 */
export function heuristicIntent(text: string): RoutingIntentId | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  const hits = (Object.keys(KEYWORDS) as RoutingIntentId[]).filter(
    (id) => id !== "quick" && KEYWORDS[id].test(trimmed),
  );
  if (hits.length === 1) return hits[0]!;
  if (hits.length === 0 && trimmed.length <= 40 && !trimmed.includes("\n")) return "quick";
  return null;
}

/** Light, mid or strong, read from the model's name; unknown names count as mid. */
export function modelTier(model: Pick<ServerProviderModel, "slug" | "name">): RoutingTier {
  const name = `${model.slug} ${model.name ?? ""}`.toLowerCase();
  if (/(haiku|mini|flash|lite|nano|small|instant|fast)/.test(name)) return "light";
  if (/(opus|ultra|\bmax\b|-max|\bpro\b|-pro\b|heavy)/.test(name)) return "strong";
  return "mid";
}

export interface RouteCandidate {
  readonly instanceId: ProviderInstanceId;
  readonly driver: string;
  readonly instanceName: string;
  readonly model: string;
  readonly modelName: string;
  readonly tier: RoutingTier;
  readonly order: number;
  readonly snapshot: ServerProvider;
}

/** Every model the composer could switch to now, in the picker's order. */
export function listRouteCandidates(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  disabledReason: (instanceId: ProviderInstanceId, model: string) => string | null,
): RouteCandidate[] {
  let order = 0;
  return entries
    .filter((entry) => entry.enabled && entry.isAvailable && entry.status === "ready")
    .flatMap((entry) =>
      entry.models
        .filter((model) => !model.isLegacy && disabledReason(entry.instanceId, model.slug) === null)
        .map((model) => ({
          instanceId: entry.instanceId,
          driver: entry.driverKind,
          instanceName: entry.displayName,
          model: model.slug,
          modelName: model.name ?? model.slug,
          tier: modelTier(model),
          order: order++,
          snapshot: entry.snapshot,
        })),
    );
}

const FALLBACK_TIERS: Record<RoutingTier, readonly RoutingTier[]> = {
  strong: ["strong", "mid", "light"],
  mid: ["mid", "strong", "light"],
  light: ["light", "mid", "strong"],
};

export interface RouteDecision {
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly modelName: string;
  readonly instanceName: string;
  readonly intent: RoutingIntent;
  readonly tier: RoutingTier;
  /** Why this account: kept for the prompt cache, or moved because the current one ran out. */
  readonly account: "kept" | "quota" | "only";
  readonly changed: boolean;
}

/** The soonest reset among windows that still have quota, so less is wasted at the reset. */
function renewsAt(snapshot: ServerProvider, model: string): number {
  const windows = (snapshot.usageLimits?.windows ?? []).filter(
    (window) =>
      (window.modelIds === undefined || window.modelIds.includes(model)) &&
      remainingPercent(window) > 0,
  );
  const times = windows
    .map((window) => (window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN))
    .filter(Number.isFinite);
  return times.length > 0 ? Math.min(...times) : Number.POSITIVE_INFINITY;
}

export function chooseRoute(input: {
  readonly candidates: readonly RouteCandidate[];
  readonly intent: RoutingIntent;
  readonly current: { readonly instanceId: ProviderInstanceId; readonly model: string } | null;
  readonly now: number;
  /** Aesthetic work goes to Claude when the thread can still pick its provider. */
  readonly preferDriver?: string | undefined;
}): RouteDecision | null {
  const { candidates, intent, current, now } = input;
  const usable = candidates.filter(
    (candidate) => !exhaustedUsageWindow(candidate.snapshot, now, candidate.model),
  );
  if (usable.length === 0) return null;
  const preferred =
    input.preferDriver && usable.some((c) => c.driver === input.preferDriver)
      ? usable.filter((c) => c.driver === input.preferDriver)
      : usable;
  for (const tier of FALLBACK_TIERS[intent.tier]) {
    const pool = preferred.filter((candidate) => candidate.tier === tier);
    if (pool.length === 0) continue;
    // The model: the thread's own when it is in this tier, else the first the picker lists.
    const model =
      current && pool.some((candidate) => candidate.model === current.model)
        ? current.model
        : pool.toSorted((a, b) => a.order - b.order)[0]!.model;
    const accounts = pool.filter((candidate) => candidate.model === model);
    const kept = current
      ? accounts.find((candidate) => candidate.instanceId === current.instanceId)
      : undefined;
    const chosen =
      kept ??
      accounts.toSorted(
        (a, b) => renewsAt(a.snapshot, model) - renewsAt(b.snapshot, model) || a.order - b.order,
      )[0]!;
    const currentExhausted =
      current !== null &&
      candidates.some((c) => c.instanceId === current.instanceId) &&
      !usable.some((c) => c.instanceId === current.instanceId);
    return {
      instanceId: chosen.instanceId,
      model: chosen.model,
      modelName: chosen.modelName,
      instanceName: chosen.instanceName,
      intent,
      tier,
      account: kept ? "kept" : currentExhausted ? "quota" : accounts.length > 1 ? "quota" : "only",
      changed:
        current === null || current.instanceId !== chosen.instanceId || current.model !== chosen.model,
    };
  }
  return null;
}

/** One line for the composer: "自动 · 写代码 / 修 bug → Opus 5.5". */
export function describeRoute(decision: RouteDecision): string {
  const account = decision.account === "quota" ? ` · 换到 ${decision.instanceName}` : "";
  return `自动 · ${decision.intent.label} → ${decision.modelName}${account}`;
}
