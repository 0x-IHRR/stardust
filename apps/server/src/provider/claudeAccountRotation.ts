import type {
  OrchestrationV2DispatchReason,
  ServerProvider,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { quotaReadingStale } from "@t3tools/shared/usageLimits";

const BLOCKED_AT_PERCENT = 95;

type RotationAccount = Pick<ServerProvider, "instanceId" | "auth" | "usageLimits">;

function isSubscription(provider: RotationAccount): boolean {
  const type = provider.auth.type?.toLowerCase().replace(/[\s_-]+/g, "");
  if (
    provider.auth.endpoint ||
    type === "apikey" ||
    type === "customendpoint" ||
    type === "bedrock" ||
    type === "vertex"
  ) {
    return false;
  }
  return (
    type?.endsWith("subscription") === true ||
    /^(?:free|pro|max(?:5|20)?(?:x|plan)?|ultra|team|enterprise)$/.test(type ?? "") ||
    provider.usageLimits?.windows.some(isSubscriptionWindow) === true
  );
}

function isSubscriptionWindow(window: ServerProviderUsageWindow): boolean {
  return window.id === "five_hour" || window.id === "seven_day";
}

function bindingWindow(provider: RotationAccount, now: number) {
  if (!provider.usageLimits || quotaReadingStale(provider.usageLimits, now)) return undefined;
  let binding: ServerProviderUsageWindow | undefined;
  for (const window of provider.usageLimits.windows) {
    if (!isSubscriptionWindow(window)) continue;
    if (window.resetsAt !== undefined && Date.parse(window.resetsAt) <= now) continue;
    if (binding === undefined || window.usedPercent >= binding.usedPercent) binding = window;
  }
  return binding;
}

export function makeClaudeAccountRotation() {
  let lastUnknownId: ServerProvider["instanceId"] | undefined;
  return <Account extends RotationAccount>(input: {
    /** Enabled Claude instances in this project, including accounts that are signed out. */
    readonly accounts: ReadonlyArray<Account>;
    readonly canDispatch: (provider: Account) => boolean;
    readonly now: number;
  }):
    | { readonly provider: Account; readonly reason: OrchestrationV2DispatchReason }
    | "unavailable"
    | "unmanaged" => {
    const subscriptions = input.accounts.filter(isSubscription);
    if (subscriptions.length === 0) return "unmanaged";

    const readings = subscriptions.map((provider) => ({
      provider,
      binding:
        provider.auth.status === "authenticated" ? bindingWindow(provider, input.now) : undefined,
    }));
    let best: (typeof readings)[number] | undefined;
    const unknown: Account[] = [];
    for (const { provider, binding } of readings) {
      if (provider.auth.status === "unauthenticated" || !input.canDispatch(provider)) continue;
      if (binding === undefined) unknown.push(provider);
      else if (
        binding.usedPercent < BLOCKED_AT_PERCENT &&
        (best?.binding === undefined || binding.usedPercent < best.binding.usedPercent)
      ) {
        best = { provider, binding };
      }
    }
    if (best?.binding) {
      return {
        provider: best.provider,
        reason: {
          kind: "quota",
          window: best.binding.id === "seven_day" ? "weekly" : "session",
          remainingPercent: 100 - best.binding.usedPercent,
        },
      };
    }
    if (unknown.length > 0) {
      const lastIndex = unknown.findIndex((provider) => provider.instanceId === lastUnknownId);
      const provider = unknown[(lastIndex + 1) % unknown.length]!;
      lastUnknownId = provider.instanceId;
      return { provider, reason: { kind: "quota-rotation" } };
    }
    return "unavailable";
  };
}
