import { ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeClaudeAccountRotation } from "./claudeAccountRotation.ts";

const checkedAt = "2026-12-05T00:00:00.000Z";
const now = Date.parse(checkedAt);
const account = (
  id: string,
  usage?: readonly [session: number, weekly: number],
  auth: ServerProvider["auth"] = { status: "authenticated", type: "max" },
): Pick<ServerProvider, "instanceId" | "auth" | "usageLimits"> => ({
  instanceId: ProviderInstanceId.make(id),
  auth,
  ...(usage
    ? {
        usageLimits: {
          checkedAt,
          windows: [
            { id: "five_hour", kind: "session", label: "Session", usedPercent: usage[0] },
            { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: usage[1] },
          ],
        },
      }
    : {}),
});
const paid = account("example-endpoint", undefined, {
  status: "authenticated",
  type: "customEndpoint",
});
const canDispatch = () => true;

describe("Claude delegation account rotation", () => {
  it("uses the higher of both windows and prefers the most remaining subscription quota", () => {
    const rotate = makeClaudeAccountRotation();
    const one = account("sample-sub-a", [85, 15]);
    const two = account("sample-sub-b", [5, 79]);
    const three = account("another-subscription", [98, 12]);
    const signedOut = account("signed-out", [5, 5], { status: "unauthenticated", type: "max" });
    expect(rotate({ accounts: [one, two, three, signedOut, paid], canDispatch, now })).toEqual({
      provider: two,
      reason: { kind: "quota", window: "weekly", remainingPercent: 21 },
    });
    expect(
      rotate({ accounts: [one, two], canDispatch: (provider) => provider !== two, now }),
    ).toEqual({
      provider: one,
      reason: { kind: "quota", window: "session", remainingPercent: 15 },
    });
  });

  it("never falls back to a paid endpoint when subscriptions are blocked", () => {
    const rotate = makeClaudeAccountRotation();
    const one = account("sample-sub-a", [95, 20]);
    const two = account("sample-sub-b", [20, 97]);
    expect(rotate({ accounts: [one, two, paid], canDispatch, now })).toBe("unavailable");
    const signedOut = { ...two, auth: { status: "unauthenticated" as const } };
    expect(rotate({ accounts: [one, signedOut, paid], canDispatch, now })).toBe("unavailable");
    const unknown = account("sample-sub-b");
    expect(rotate({ accounts: [one, unknown, paid], canDispatch, now })).toEqual({
      provider: unknown,
      reason: { kind: "quota-rotation" },
    });
    expect(rotate({ accounts: [paid], canDispatch, now })).toBe("unmanaged");
  });

  it("round-robins instances with unknown quota, including stale readings", () => {
    const rotate = makeClaudeAccountRotation();
    const one = account("sample-sub-a", [99, 99]);
    const two = account("sample-sub-b");
    const at = now + 11 * 60_000;
    const input = { accounts: [one, two, paid], canDispatch, now: at };
    expect([rotate(input), rotate(input), rotate(input)]).toEqual(
      [one, two, one].map((provider) => ({ provider, reason: { kind: "quota-rotation" } })),
    );
  });
});
