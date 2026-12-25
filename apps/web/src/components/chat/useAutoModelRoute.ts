import type { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { create } from "zustand";
import { useClientSettings } from "~/hooks/useSettings";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import type { ProviderInstanceEntry } from "../../providerInstances";
import {
  chooseRoute,
  heuristicIntent,
  listRouteCandidates,
  ROUTING_INTENTS,
  type RouteDecision,
  type RoutingIntentId,
} from "./autoModelRouting";

/** The last automatic decision per thread, shown on the model chip. */
type RecordedRoute = RouteDecision & {
  readonly via: "rule" | "model";
  readonly threadKey: string;
  /** How long the send waited on routing; 0 when a rule or the cache had the answer. */
  readonly waitedMs: number;
};
export const useAutoRouteStore = create<{
  readonly byThread: Readonly<Record<string, RecordedRoute>>;
  readonly latest: RecordedRoute | null;
  readonly record: (
    threadKey: string,
    decision: RouteDecision,
    via: "rule" | "model",
    waitedMs: number,
  ) => void;
}>((set) => ({
  byThread: {},
  latest: null,
  record: (threadKey, decision, via, waitedMs) =>
    set((state) => {
      const entry = { ...decision, via, threadKey, waitedMs };
      return { byThread: { ...state.byThread, [threadKey]: entry }, latest: entry };
    }),
}));

// Only classify on send. Unsent drafts must stay local.
const SEND_BUDGET_MS = 1200;
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_LIMIT = 200;
/** A classifier that failed or timed out rests this long; the first good answer clears it. */
const FAILURE_REST_MS = 30_000;

type Classified = RoutingIntentId | null;
const cache = new Map<string, { readonly intent: Classified; readonly at: number }>();
const inFlight = new Map<string, Promise<Classified | undefined>>();
let restUntil = 0;

function cached(text: string, now: number): { readonly intent: Classified } | null {
  const hit = cache.get(text);
  if (!hit) return null;
  if (now - hit.at > CACHE_TTL_MS) {
    cache.delete(text);
    return null;
  }
  return hit;
}

function remember(text: string, intent: Classified) {
  cache.delete(text);
  cache.set(text, { intent, at: Date.now() });
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
}

/** The classifier reads the start and end of a long message: 3000 + 1000 characters, as magpie does. */
export function classifierText(text: string): string {
  const trimmed = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  return trimmed.length <= 4000 ? trimmed : `${trimmed.slice(0, 3000)}\n…\n${trimmed.slice(-1000)}`;
}

function withBudget<T>(pending: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    pending,
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Decides the model for the turn about to be sent, or returns null to leave the composer as is.
 * It never touches the draft; the caller applies the decision once the wait is over.
 */
export function useAutoModelRoute(input: {
  readonly environmentId: EnvironmentId;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly getModelDisabledReason: (instanceId: ProviderInstanceId, model: string) => string | null;
}) {
  const enabled = useClientSettings((settings) => settings.autoModelRouting);
  const classify = useAtomCommand(serverEnvironment.classifyTurnIntent, { reportFailure: false });
  /** One classifier call per distinct text, shared by concurrent sends. */
  const classifyText = (text: string): Promise<Classified | undefined> => {
    const pending = inFlight.get(text);
    if (pending) return pending;
    const call = classify({
      environmentId: input.environmentId,
      input: {
        text,
        intents: ROUTING_INTENTS.map((intent) => intent.classifierLabel),
        modelSelection: null,
      },
    })
      .then((result) => {
        if (result._tag !== "Success") {
          restUntil = Date.now() + FAILURE_REST_MS;
          return undefined;
        }
        restUntil = 0;
        const index = result.value.intentIndex;
        const intent = index === null ? null : (ROUTING_INTENTS[index]?.id ?? null);
        remember(text, intent);
        return intent;
      })
      .catch(() => {
        restUntil = Date.now() + FAILURE_REST_MS;
        return undefined;
      })
      .finally(() => inFlight.delete(text));
    inFlight.set(text, call);
    return call;
  };
  const decide = async (turn: {
    readonly text: string;
    readonly hasImages: boolean;
    readonly current: { readonly instanceId: ProviderInstanceId; readonly model: string } | null;
    readonly lockedDriver: string | null;
  }): Promise<{ decision: RouteDecision; via: "rule" | "model"; waitedMs: number } | null> => {
    if (!enabled) return null;
    const startedAt = performance.now();
    const candidates = listRouteCandidates(
      input.providerInstanceEntries,
      input.getModelDisabledReason,
    );
    if (candidates.length < 2) return null;
    const text = classifierText(turn.text);
    let via: "rule" | "model" = "rule";
    let waited = false;
    let intentId: RoutingIntentId | null = heuristicIntent(text);
    if (intentId === null && text.length > 0) {
      const hit = cached(text, Date.now());
      if (hit) {
        intentId = hit.intent;
        via = "model";
      } else if (inFlight.has(text) || Date.now() >= restUntil) {
        waited = true;
        const answer = await withBudget(classifyText(text), SEND_BUDGET_MS);
        if (answer !== null && answer !== undefined) {
          intentId = answer;
          via = "model";
        }
      }
    }
    if (intentId === null) return null;
    // A picture needs at least a mid model to read it well.
    const picked = ROUTING_INTENTS.find((intent) => intent.id === intentId)!;
    const intent =
      turn.hasImages && picked.tier === "light" ? { ...picked, tier: "mid" as const } : picked;
    const decision = chooseRoute({
      candidates,
      intent,
      current: turn.current,
      now: Date.now(),
      preferDriver: intent.id === "design" && turn.lockedDriver === null ? "claudeAgent" : undefined,
    });
    const waitedMs = waited ? Math.round(performance.now() - startedAt) : 0;
    return decision ? { decision, via, waitedMs } : null;
  };
  return { enabled, decide };
}
